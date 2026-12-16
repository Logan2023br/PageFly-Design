import "server-only";
import { db as upsellDb } from "@/lib/upsell/db";
import { databaseUrl } from "@/lib/db";
import { sheetsWrite } from "@/lib/sheet";

/* ==========================================================================
   Every upsell workflow's tables, copied to Google Sheets — one spreadsheet
   per workflow, one tab per table, plus a "Tổng quan" tab saying what was
   copied and when.

   STEP 1 OF MOVING THE UPSELLS OFF POSTGRES. The database is going away; the
   sheets become the upsells' store. Until the code reads from them, this is
   a full copy: every row, every column, written as the database holds it
   (timestamps as ISO text, JSON as JSON text), so nothing is lost and the
   next step can load it back as it was. Only the upsells — the build pages
   (collection sets, Claude Build, the merchant app) stay where they are.

   Each run rewrites each tab whole (clear, resize, write), so a tab is
   always one moment's copy. Every 6 hours, and on demand from
   POST /api/admin/sheets-backup (owner only). Written with the service
   account the other sheets use (URSP_SHEET_SA_JSON), which must be an
   Editor of every spreadsheet below.

   A cell holds at most 50,000 characters: a longer value is cut, and the
   Tổng quan tab counts how many were. Binary columns are written as
   "[N bytes]" — there are none in the upsell tables today.
   ========================================================================== */

export type Workflow = { key: string; label: string; sheetId: string; tables: string[] };

export const WORKFLOWS: Workflow[] = [
  {
    key: "ursp",
    label: "Upsell Responsive",
    sheetId: "1gcWlQtmHiCd02mptQzOAAk3_igc4hRgrIq71ApGLFMU",
    tables: ["ursp_targets", "ursp_notes", "ursp_events", "ursp_recap_rows", "ursp_categories", "ursp_settings", "ursp_state"],
  },
  { key: "rso", label: "Radar Sold Out", sheetId: "1ijihiBPoyCDalCRUzH_6gJY_NDlJMr9TMYTV-cU3XRc", tables: ["rso_targets", "rso_events", "rso_settings", "rso_state"] },
  { key: "nff", label: "Feedback New Feature", sheetId: "1dARDMBaU3lVrizYbE4o04V7FE8xZ9MWxftiGDFyW9aU", tables: ["nff_targets", "nff_events", "nff_settings", "nff_state"] },
  { key: "ucp2", label: "Upsell Collection Pages", sheetId: "1kCgSs7cAV3-XwBt01t9qdDZnksafKfpdD7d2S2icCk8", tables: ["ucp2_rows", "ucp2_events", "ucp2_state"] },
  {
    key: "ssu",
    label: "Store Set Upsell",
    sheetId: "1oZfmJr13Pr7uJ1f3BV8HR-CmGcRjSbV3hIq8pdYdE1s",
    tables: ["ssu_customers", "ssu_selections", "ssu_messages", "ssu_events", "ssu_settings"],
  },
  {
    key: "upsell",
    label: "Upsell Build Pages",
    sheetId: "11rPh4BXoAIGCq5TaLyI4IjiRIrTq1dbwhzGmYS_yhMI",
    tables: ["upsell_leads", "upsell_designs", "upsell_pages", "upsell_messages", "upsell_installs", "upsell_events", "upsell_settings", "upsell_reports"],
  },
  {
    key: "shared",
    label: "Danh sách dừng & dùng chung",
    sheetId: "1iIuyx27MT7cgVVQsw82IpCIgeudQnrsjr_Th3Xge7rI",
    tables: ["upsell_stoplist", "global_stop", "global_stop_state", "sale_sheet_rows"],
  },
];

const CELL_MAX = 49_000;
const CHUNK_ROWS = 2_000;
const EVERY_MS = 6 * 60 * 60 * 1000;
/* the service account may make 60 writes a minute: keep well under it */
const PAUSE_MS = 1_200;

const sa = () => process.env.URSP_SHEET_SA_JSON?.trim() || process.env.GOOGLE_SA_JSON?.trim() || null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type TableResult = { table: string; rows: number; columns: number; cut: number; error: string | null };
export type BackupResult = { workflow: string; label: string; sheetId: string; at: string; tables: TableResult[]; error: string | null };

let last: BackupResult[] = [];
let running: Promise<BackupResult[]> | null = null;

export const lastBackup = () => ({ running: running !== null, results: last });

function cell(v: unknown): { value: string | number | boolean; cut: boolean } {
  if (v === null || v === undefined) return { value: "", cut: false };
  if (typeof v === "number") return { value: Number.isFinite(v) ? v : String(v), cut: false };
  if (typeof v === "boolean") return { value: v, cut: false };
  if (typeof v === "bigint") return { value: v.toString(), cut: false };
  if (v instanceof Date) return { value: v.toISOString(), cut: false };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { value: `[${v.byteLength} bytes]`, cut: false };
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > CELL_MAX ? { value: `${s.slice(0, CELL_MAX)}…[cắt, ${s.length} ký tự]`, cut: true } : { value: s, cut: false };
}

type Meta = { sheets?: { properties: { sheetId: number; title: string } }[] };

async function tabs(sheetId: string, key: string): Promise<Map<string, number>> {
  const m = await sheetsWrite<Meta>(sheetId, "?fields=sheets.properties", key, undefined, "GET");
  return new Map((m.sheets ?? []).map((s) => [s.properties.title, s.properties.sheetId]));
}

const a1 = (title: string) => `'${title.replace(/'/g, "''")}'`;

/** Clear the tab (made if missing), size it to the data, write header + rows in chunks. */
async function writeTab(sheetId: string, key: string, have: Map<string, number>, title: string, rows: (string | number | boolean)[][]): Promise<void> {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const need = { rowCount: Math.max(rows.length + 10, 100), columnCount: Math.max(cols, 5) };
  let tabId = have.get(title);
  if (tabId === undefined) {
    const r = await sheetsWrite<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(sheetId, ":batchUpdate", key, {
      requests: [{ addSheet: { properties: { title, gridProperties: { ...need, frozenRowCount: 1 } } } }],
    });
    tabId = r.replies[0].addSheet.properties.sheetId;
    have.set(title, tabId);
  } else {
    await sheetsWrite(sheetId, ":batchUpdate", key, {
      requests: [
        { updateSheetProperties: { properties: { sheetId: tabId, gridProperties: { ...need, frozenRowCount: 1 } }, fields: "gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount" } },
      ],
    });
    await sheetsWrite(sheetId, `/values/${encodeURIComponent(a1(title))}:clear`, key, {});
  }
  await sleep(PAUSE_MS);
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) {
    const part = rows.slice(i, i + CHUNK_ROWS);
    const range = encodeURIComponent(`${a1(title)}!A${i + 1}`);
    await sheetsWrite(sheetId, `/values/${range}?valueInputOption=RAW`, key, { values: part }, "PUT");
    await sleep(PAUSE_MS);
  }
}

async function backupWorkflow(w: Workflow, key: string): Promise<BackupResult> {
  const at = new Date().toISOString();
  const out: BackupResult = { workflow: w.key, label: w.label, sheetId: w.sheetId, at, tables: [], error: null };
  if (!w.sheetId) return { ...out, error: "Chưa có file sheet" };
  try {
    const p = await upsellDb();
    const have = await tabs(w.sheetId, key);
    for (const table of w.tables) {
      const res: TableResult = { table, rows: 0, columns: 0, cut: 0, error: null };
      try {
        const exists = await p.query<{ ok: boolean }>("select to_regclass('public.' || $1) is not null as ok", [table]);
        if (!exists.rows[0]?.ok) {
          res.error = "Bảng không có trong database";
        } else {
          const q = await p.query(`select * from ${table} order by 1`);
          const names = q.fields.map((f) => f.name);
          const body = q.rows.map((r) =>
            names.map((n) => {
              const c = cell((r as Record<string, unknown>)[n]);
              if (c.cut) res.cut++;
              return c.value;
            }),
          );
          await writeTab(w.sheetId, key, have, table, [names, ...body]);
          res.rows = body.length;
          res.columns = names.length;
        }
      } catch (err) {
        res.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
      out.tables.push(res);
    }
    await writeTab(w.sheetId, key, have, "Tổng quan", [
      ["Workflow", w.label],
      ["Sao lưu lúc (UTC)", at],
      [],
      ["Bảng (tab)", "Số dòng", "Số cột", "Ô bị cắt (>49.000 ký tự)", "Lỗi"],
      ...out.tables.map((t) => [t.table, t.rows, t.columns, t.cut, t.error ?? ""]),
    ]);
  } catch (err) {
    out.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  }
  return out;
}

/** Every workflow's tables to its sheet, one workflow after another. */
export async function runSheetsBackup(): Promise<BackupResult[]> {
  running ??= (async () => {
    try {
      const key = sa();
      if (!key) throw new Error("Server chưa có service account (URSP_SHEET_SA_JSON)");
      const results: BackupResult[] = [];
      for (const w of WORKFLOWS) {
        const r = await backupWorkflow(w, key);
        results.push(r);
        console.log(`[sheets-backup] ${w.key}: ${r.error ?? r.tables.map((t) => `${t.table} ${t.error ? `lỗi: ${t.error}` : t.rows}`).join(", ")}`);
      }
      last = results;
      return results;
    } finally {
      running = null;
    }
  })();
  return running;
}

let timer: NodeJS.Timeout | null = null;

/** Two minutes after the server starts, then every 6 hours — only with a database and a service account. */
export function startSheetsBackupTimer(): void {
  if (timer || !databaseUrl() || !sa() || !WORKFLOWS.some((w) => w.sheetId)) return;
  const tick = () => void runSheetsBackup().catch((err) => console.error("[sheets-backup]", err));
  setTimeout(tick, 2 * 60 * 1000).unref?.();
  timer = setInterval(tick, EVERY_MS);
  timer.unref?.();
}
