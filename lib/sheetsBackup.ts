import "server-only";
import { Pool } from "pg";
import { databaseUrl } from "@/lib/db";
import { sheetsWrite } from "@/lib/sheet";
import { labelOf } from "@/lib/sheetLabels";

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

/** A table and the tab it is written to — a plain name, not the table's. */
export type Table = { table: string; tab: string };
export type Workflow = { key: string; label: string; sheetId: string; tables: Table[] };

const t = (table: string, tab: string): Table => ({ table, tab });
const EVENTS = "Lịch sử hoạt động";
const SETTINGS = "Cài đặt";
const STATE = "Trạng thái hệ thống";

export const WORKFLOWS: Workflow[] = [
  {
    key: "ursp",
    label: "Upsell Responsive",
    sheetId: "1gcWlQtmHiCd02mptQzOAAk3_igc4hRgrIq71ApGLFMU",
    tables: [
      t("ursp_targets", "Danh sách store"),
      t("ursp_notes", "Ghi chú team"),
      t("ursp_events", EVENTS),
      t("ursp_recap_rows", "Ticket Recap"),
      t("ursp_categories", "Phân loại lỗi"),
      t("ursp_settings", SETTINGS),
      t("ursp_state", STATE),
    ],
  },
  {
    key: "rso",
    label: "Radar Sold Out",
    sheetId: "1ijihiBPoyCDalCRUzH_6gJY_NDlJMr9TMYTV-cU3XRc",
    tables: [t("rso_targets", "Danh sách store"), t("rso_events", EVENTS), t("rso_settings", SETTINGS), t("rso_state", STATE)],
  },
  {
    key: "nff",
    label: "Feedback New Feature",
    sheetId: "1dARDMBaU3lVrizYbE4o04V7FE8xZ9MWxftiGDFyW9aU",
    tables: [t("nff_targets", "Danh sách store"), t("nff_events", EVENTS), t("nff_settings", SETTINGS), t("nff_state", STATE)],
  },
  {
    key: "ucp2",
    label: "Upsell Collection Pages",
    sheetId: "1kCgSs7cAV3-XwBt01t9qdDZnksafKfpdD7d2S2icCk8",
    tables: [t("ucp2_rows", "Danh sách store"), t("ucp2_events", EVENTS), t("ucp2_state", STATE)],
  },
  {
    key: "ssu",
    label: "Store Set Upsell",
    sheetId: "1oZfmJr13Pr7uJ1f3BV8HR-CmGcRjSbV3hIq8pdYdE1s",
    tables: [
      t("ssu_customers", "Khách hàng"),
      t("ssu_selections", "Bộ khách đã chọn"),
      t("ssu_messages", "Tin nhắn"),
      t("ssu_events", EVENTS),
      t("ssu_settings", SETTINGS),
    ],
  },
  {
    key: "upsell",
    label: "Upsell Build Pages",
    sheetId: "11rPh4BXoAIGCq5TaLyI4IjiRIrTq1dbwhzGmYS_yhMI",
    tables: [
      t("upsell_leads", "Danh sách lead"),
      t("upsell_designs", "Thiết kế"),
      t("upsell_pages", "Page đã build"),
      t("upsell_messages", "Tin nhắn"),
      t("upsell_installs", "Lượt cài page"),
      t("upsell_events", EVENTS),
      t("upsell_settings", SETTINGS),
      t("upsell_reports", "Báo cáo tuần"),
    ],
  },
  {
    key: "shared",
    label: "Danh sách dừng & dùng chung",
    sheetId: "1iIuyx27MT7cgVVQsw82IpCIgeudQnrsjr_Th3Xge7rI",
    tables: [
      t("upsell_stoplist", "Stop email từng mục"),
      t("global_stop", "Danh sách dừng chung"),
      t("global_stop_state", "Trạng thái nguồn dừng"),
      t("sale_sheet_rows", "Hàng chờ ghi sheet Sale"),
    ],
  },
];

const OVERVIEW = "Tổng quan";
/* the tab a new spreadsheet comes with, dropped once it is empty and others exist */
const BLANK_TABS = ["Sheet1", "Trang tính1"];

const CELL_MAX = 49_000;
const CHUNK_ROWS = 2_000;
const EVERY_MS = 6 * 60 * 60 * 1000;
/* the service account may make 60 writes a minute: keep well under it */
const PAUSE_MS = 1_200;

const sa = () => process.env.URSP_SHEET_SA_JSON?.trim() || process.env.GOOGLE_SA_JSON?.trim() || null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type TableResult = { table: string; tab: string; rows: number; columns: number; cut: number; error: string | null };
export type BackupResult = { workflow: string; label: string; sheetId: string; at: string; tables: TableResult[]; error: string | null };

/* Postgres itself, never the upsells' pool: on the sheets store (UPSELL_STORE=sheets)
   that pool IS the sheets, and the copy is made only from the database. */
let pgPool: Pool | null = null;
function postgres(): Pool {
  const url = databaseUrl();
  if (!url) throw new Error("Không có DATABASE_URL");
  return (pgPool ??= new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false }, max: 2 }));
}

let last: BackupResult[] = [];
let running: Promise<BackupResult[]> | null = null;

export const lastBackup = () => ({ running: running !== null, results: last });

/**
 * A value as a cell. A JSON column (`json`) is always written as JSON text —
 * "" as `""`, "abc" as `"abc"`, 10 as `10` — so it reads back as the same
 * JSON value; an empty cell is SQL null.
 */
export function cell(v: unknown, json = false): { value: string | number | boolean; cut: boolean } {
  if (v === null || v === undefined) return { value: "", cut: false };
  if (json) {
    const s = JSON.stringify(v);
    return s.length > CELL_MAX ? { value: `${s.slice(0, CELL_MAX)}…[cắt, ${s.length} ký tự]`, cut: true } : { value: s, cut: false };
  }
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

export const a1 = (title: string) => `'${title.replace(/'/g, "''")}'`;

/** Clear the tab (made if missing), size it to the data, write header + rows in chunks. */
async function writeTab(
  sheetId: string,
  key: string,
  have: Map<string, number>,
  title: string,
  rows: (string | number | boolean)[][],
  opts: { was?: string; index?: number } = {},
): Promise<void> {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const need = { rowCount: Math.max(rows.length + 10, 100), columnCount: Math.max(cols, 5) };
  /* a tab written under its old name (the table's) is renamed, not doubled */
  if (!have.has(title) && opts.was && have.has(opts.was)) {
    const old = have.get(opts.was)!;
    await sheetsWrite(sheetId, ":batchUpdate", key, {
      requests: [{ updateSheetProperties: { properties: { sheetId: old, title }, fields: "title" } }],
    });
    have.delete(opts.was);
    have.set(title, old);
  }
  let tabId = have.get(title);
  if (tabId === undefined) {
    const r = await sheetsWrite<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(sheetId, ":batchUpdate", key, {
      requests: [{ addSheet: { properties: { title, ...(opts.index !== undefined ? { index: opts.index } : {}), gridProperties: { ...need, frozenRowCount: 1 } } } }],
    });
    tabId = r.replies[0].addSheet.properties.sheetId;
    have.set(title, tabId);
  } else {
    await sheetsWrite(sheetId, ":batchUpdate", key, {
      requests: [
        {
          updateSheetProperties: {
            properties: { sheetId: tabId, ...(opts.index !== undefined ? { index: opts.index } : {}), gridProperties: { ...need, frozenRowCount: 1 } },
            fields: `gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount${opts.index !== undefined ? ",index" : ""}`,
          },
        },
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

/** The spreadsheet's starting tab, once it is empty and the copy's tabs are there. */
async function dropBlankTabs(sheetId: string, key: string, have: Map<string, number>): Promise<void> {
  for (const name of BLANK_TABS) {
    const id = have.get(name);
    if (id === undefined || have.size < 2) continue;
    const r = await sheetsWrite<{ values?: unknown[][] }>(sheetId, `/values/${encodeURIComponent(`${a1(name)}!A1:Z50`)}`, key, undefined, "GET");
    if (r.values?.some((row) => row.some((c) => c !== ""))) continue;
    await sheetsWrite(sheetId, ":batchUpdate", key, { requests: [{ deleteSheet: { sheetId: id } }] });
    have.delete(name);
  }
}

async function backupWorkflow(w: Workflow, key: string): Promise<BackupResult> {
  const at = new Date().toISOString();
  const out: BackupResult = { workflow: w.key, label: w.label, sheetId: w.sheetId, at, tables: [], error: null };
  if (!w.sheetId) return { ...out, error: "Chưa có file sheet" };
  try {
    const p = postgres();
    const have = await tabs(w.sheetId, key);
    for (const [i, { table, tab }] of w.tables.entries()) {
      const res: TableResult = { table, tab, rows: 0, columns: 0, cut: 0, error: null };
      try {
        const exists = await p.query<{ ok: boolean }>("select to_regclass('public.' || $1) is not null as ok", [table]);
        if (!exists.rows[0]?.ok) {
          res.error = "Bảng không có trong database";
        } else {
          const q = await p.query(`select * from ${table} order by 1`);
          const names = q.fields.map((f) => f.name);
          /* json (114) and jsonb (3802) columns */
          const json = new Set(q.fields.filter((f) => f.dataTypeID === 114 || f.dataTypeID === 3802).map((f) => f.name));
          const body = q.rows.map((r) =>
            names.map((n) => {
              const c = cell((r as Record<string, unknown>)[n], json.has(n));
              if (c.cut) res.cut++;
              return c.value;
            }),
          );
          await writeTab(w.sheetId, key, have, tab, [names.map(labelOf), ...body], { was: table, index: i + 1 });
          res.rows = body.length;
          res.columns = names.length;
        }
      } catch (err) {
        res.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
      out.tables.push(res);
    }
    await writeTab(
      w.sheetId,
      key,
      have,
      OVERVIEW,
      [
        ["Workflow", w.label],
        ["Sao lưu lúc (giờ VN)", new Date(at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })],
        [],
        ["Tab", "Số dòng", "Số cột", "Ô bị cắt (quá 49.000 ký tự)", "Lỗi"],
        ...out.tables.map((r) => [r.tab, r.rows, r.columns, r.cut, r.error ?? ""]),
      ],
      { index: 0 },
    );
    await dropBlankTabs(w.sheetId, key, have);
  } catch (err) {
    out.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  }
  return out;
}

/** Every workflow's tables to its sheet, one workflow after another. Never on
    the sheets store, past the move (lib/sheetStore.ts makes the last copy itself). */
export async function runSheetsBackup(opts: { move?: boolean } = {}): Promise<BackupResult[]> {
  if (!opts.move && process.env.UPSELL_STORE?.trim().toLowerCase() === "sheets")
    throw new Error("Đang dùng Google Sheets làm nơi lưu: không chép từ database đè lên nữa");
  running ??= (async () => {
    try {
      const key = sa();
      if (!key) throw new Error("Server chưa có service account (URSP_SHEET_SA_JSON)");
      const results: BackupResult[] = [];
      for (const w of WORKFLOWS) {
        const r = await backupWorkflow(w, key);
        results.push(r);
        console.log(`[sheets-backup] ${w.key}: ${r.error ?? r.tables.map((x) => `${x.table} ${x.error ? `lỗi: ${x.error}` : x.rows}`).join(", ")}`);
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
  /* once the sheets are the store, a copy from the database would overwrite them */
  if (process.env.UPSELL_STORE?.trim().toLowerCase() === "sheets") return;
  if (timer || !databaseUrl() || !sa() || !WORKFLOWS.some((w) => w.sheetId)) return;
  const tick = () => void runSheetsBackup().catch((err) => console.error("[sheets-backup]", err));
  setTimeout(tick, 2 * 60 * 1000).unref?.();
  timer = setInterval(tick, EVERY_MS);
  timer.unref?.();
}
