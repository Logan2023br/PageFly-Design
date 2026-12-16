import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { PGlite } from "@electric-sql/pglite";
import type { Pool, PoolClient, QueryResult } from "pg";
import { sheetsWrite } from "@/lib/sheet";
import { a1, cell, runSheetsBackup, WORKFLOWS } from "@/lib/sheetsBackup";
import { databaseUrl } from "@/lib/db";
import { columnOf, labelOf } from "@/lib/sheetLabels";

/* ==========================================================================
   The upsells' store when UPSELL_STORE=sheets: Google Sheets, not Postgres.

   ONE SPREADSHEET PER WORKFLOW, ONE TAB PER TABLE (lib/sheetsBackup.ts says
   which). The sheets are the only copy that lasts. While the server runs, a
   Postgres in memory (PGlite) holds what they hold, so every query the
   upsells already make — filters, counts, joins, locks, transactions — runs
   as it did, unchanged; this module is the one place that knows.

     LOAD   A table is filled from its tab the moment the code creates it
            (each workflow's schema runs before its first query). The schema
            is then run again, on the loaded rows, so a migration that has
            not run yet does run on the real data, and one that has is
            skipped by its own once-marker, read from the sheet.
     TRACK  Every insert, update and delete on a loaded table is recorded by
            a trigger.
     FLUSH  Shortly after (FLUSH_MS, and at most one Sheets call per
            spreadsheet per flush plus one append per table), the recorded
            changes go to the sheets: a changed row has only its changed
            cells written, a new row is appended, a deleted row is blanked
            (rows never move, so a row's place never goes stale). A failed
            flush keeps the changes and tries again.

   ONE CONNECTION. PGlite is a single session: a transaction holds it until it
   ends, and a query from elsewhere waits. Inside a transaction (sheetTx, which
   every workflow's tx helper goes through) the same code path may query the
   pool or open another transaction — those run inside it, never wait on it.

   ONE SERVER. Each server has its own copy in memory: two servers writing the
   same sheets at once would each miss the other's rows until restarted.
   ========================================================================== */

export const sheetMode = () => process.env.UPSELL_STORE?.trim().toLowerCase() === "sheets";

/* gathered for a few seconds: a busy job writes in a handful of calls a minute, under Google's quota */
const FLUSH_MS = 5_000;
const RETRY_MS = 15_000;

type Place = { sheetId: string; tab: string };
const PLACES = new Map<string, Place>(WORKFLOWS.flatMap((w) => w.tables.map((t) => [t.table, { sheetId: w.sheetId, tab: t.tab }] as const)));

const sa = () => process.env.URSP_SHEET_SA_JSON?.trim() || process.env.GOOGLE_SA_JSON?.trim() || null;
const key = () => {
  const k = sa();
  if (!k) throw new Error("UPSELL_STORE=sheets needs the service account (URSP_SHEET_SA_JSON)");
  return k;
};

/* the same parsers as the Postgres pool (lib/upsell/db.ts): ISO seconds, numbers */
const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const PARSERS = {
  1184: (v: string) => isoSeconds(new Date(v)),
  1114: (v: string) => isoSeconds(new Date(`${v}Z`)),
  1700: (v: string) => Number(v),
  20: (v: string) => Number(v),
};

/* ---------------------------------------------------------------- state */

type TableState = {
  place: Place;
  header: string[];
  /** primary-key value (JSON) → its 1-based row in the tab */
  rows: Map<string, number>;
  pk: string[];
  /** json / jsonb columns, written as JSON text */
  json: Set<string>;
};

/*
 * ONE PER PROCESS, kept on globalThis. Next may load this module more than
 * once in one server (the instrumentation's timers and the routes each get
 * their copy): two copies would be two stores, each loading, moving and
 * writing the same sheets. Every copy uses this one.
 */
type Session = { depth: number };
type State = {
  pg: PGlite | null;
  ready: Promise<PGlite> | null;
  failedAt: number;
  tables: Map<string, TableState>;
  loading: Set<string>;
  als: AsyncLocalStorage<Session>;
  held: Promise<void>;
  flushTimer: NodeJS.Timeout | null;
  flushing: Promise<void> | null;
  widen: Set<string>;
  made: Set<string>;
};
const S: State = ((globalThis as { __pfSheetStore?: State }).__pfSheetStore ??= {
  pg: null,
  ready: null,
  failedAt: 0,
  tables: new Map(),
  loading: new Set(),
  als: new AsyncLocalStorage<Session>(),
  held: Promise.resolve(),
  flushTimer: null,
  flushing: null,
  widen: new Set(),
  made: new Set(),
});
/* a start that failed is tried again, but not more often than this */
const RETRY_START_MS = 60_000;

async function engine(): Promise<PGlite> {
  if (!S.ready && S.failedAt && Date.now() - S.failedAt < RETRY_START_MS)
    throw new Error("The sheets store did not start; trying again in a minute");
  S.ready ??= (async () => {
    await moveOnce();
    const p = await PGlite.create({ parsers: PARSERS });
    await p.exec(`
      create table _sheet_changes (id bigserial primary key, tbl text not null, op text not null, old jsonb, new jsonb);
      create function _sheet_track() returns trigger language plpgsql as $f$
      begin
        insert into _sheet_changes (tbl, op, old, new)
        values (TG_TABLE_NAME, TG_OP,
                case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) end,
                case when TG_OP in ('UPDATE', 'INSERT') then to_jsonb(NEW) end);
        return null;
      end $f$;
    `);
    S.pg = p;
    return p;
  })().catch((err) => {
    /* tried again later, not stuck on this failure for the life of the process */
    S.ready = null;
    S.failedAt = Date.now();
    throw err;
  });
  return S.ready;
}

/* ---------------------------------------------------------------- the move */

/* Where the shared spreadsheet says the sheets became the store. */
const MOVED: Place = { sheetId: WORKFLOWS.find((w) => w.key === "shared")!.sheetId, tab: "Nguồn dữ liệu" };

/**
 * The first start on the sheets store, with the database still there: one
 * last full copy from it (the old server has stopped writing), then the
 * mark that the sheets are the store from now on. After that, never again.
 * A failed copy stops the start: running on a stale copy would message
 * customers twice.
 */
async function moveOnce(): Promise<void> {
  const mark = await readTab(MOVED).catch(() => null);
  if (mark?.header[0] === "Google Sheets") return;
  if (!databaseUrl()) throw new Error("UPSELL_STORE=sheets: the sheets were never filled from the database (no DATABASE_URL for the move)");
  console.log("[sheet-store] moving: one last copy from the database to the sheets");
  const results = await runSheetsBackup({ move: true });
  const bad = results.flatMap((r) => (r.error ? [`${r.label}: ${r.error}`] : r.tables.filter((t) => t.error && !/không có trong database/.test(t.error)).map((t) => `${r.label}/${t.tab}: ${t.error}`)));
  if (bad.length) throw new Error(`The move to the sheets failed — still on nothing: ${bad.join("; ")}`);
  const k = key();
  await protectTabs(k);
  const meta = await sheetsWrite<{ sheets?: { properties: { title: string } }[] }>(MOVED.sheetId, "?fields=sheets.properties.title", k, undefined, "GET");
  if (!meta.sheets?.some((s) => s.properties.title === MOVED.tab))
    await sheetsWrite(MOVED.sheetId, ":batchUpdate", k, { requests: [{ addSheet: { properties: { title: MOVED.tab } } }] });
  await sheetsWrite(MOVED.sheetId, `/values/${encodeURIComponent(`${a1(MOVED.tab)}!A1`)}?valueInputOption=RAW`, k, {
    values: [
      ["Google Sheets", "Các workflow upsell đọc và ghi trên các file sheet này. Database không còn được dùng."],
      ["Chuyển lúc (UTC)", new Date().toISOString()],
    ],
  }, "PUT");
  console.log("[sheet-store] moved: the sheets are the store");
}

/**
 * Every data tab warns before a hand edit. The server finds a row by its
 * place in the tab: a row sorted, inserted or deleted by hand would have the
 * next write land on the wrong store. Reading, filtering (filter views) and
 * copying are untouched; an edit is still possible after the warning.
 */
async function protectTabs(k: string): Promise<void> {
  for (const w of WORKFLOWS) {
    const meta = await sheetsWrite<{ sheets?: { properties: { sheetId: number; title: string }; protectedRanges?: { description?: string }[] }[] }>(
      w.sheetId,
      "?fields=sheets.properties,sheets.protectedRanges.description",
      k,
      undefined,
      "GET",
    );
    const tabs = new Set(w.tables.map((t) => t.tab));
    const requests = (meta.sheets ?? [])
      .filter((s) => tabs.has(s.properties.title) && !s.protectedRanges?.some((r) => r.description === PROTECT_NOTE))
      .map((s) => ({ addProtectedRange: { protectedRange: { range: { sheetId: s.properties.sheetId }, warningOnly: true, description: PROTECT_NOTE } } }));
    if (requests.length) await sheetsWrite(w.sheetId, ":batchUpdate", k, { requests });
  }
}
const PROTECT_NOTE = "Dữ liệu của workflow — server ghi vào đây. Đừng sắp xếp, chèn hay xoá dòng (dùng Filter view để lọc).";

/* ---------------------------------------------------------------- the one connection */


/** Wait for the connection, run fn holding it, let it go. */
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const prev = S.held;
  let free!: () => void;
  S.held = new Promise((r) => (free = r));
  await prev;
  try {
    return await fn();
  } finally {
    free();
  }
}

type Row = Record<string, unknown>;

function toResult(r: { rows: Row[]; fields: { name: string; dataTypeID: number }[]; affectedRows?: number }, command = ""): QueryResult {
  return {
    rows: r.rows,
    fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })) as QueryResult["fields"],
    rowCount: r.affectedRows ?? r.rows.length,
    command,
    oid: 0,
  };
}

const TX_WORD = /^\s*(begin|start\s+transaction|commit|end|rollback)\s*;?\s*$/i;

/** One statement or many, as pg runs them: parameters → one statement; none → any number, the last result returned. */
async function run(p: PGlite, text: string, params?: unknown[]): Promise<QueryResult> {
  const out = params && params.length ? toResult(await p.query<Row>(text, params as unknown[])) : await runText(p, text);
  if (/create\s+table/i.test(text)) await loadNew(p, text);
  return out;
}

async function runText(p: PGlite, text: string): Promise<QueryResult> {
  const results = await p.exec(text);
  const last = results[results.length - 1] ?? { rows: [], fields: [], affectedRows: 0 };
  return toResult(last as { rows: Row[]; fields: { name: string; dataTypeID: number }[]; affectedRows?: number });
}

/** A query on the pool: inside a transaction's own code, run in it; else wait for the connection. */
async function poolQuery(text: string, params?: unknown[]): Promise<QueryResult> {
  const p = await engine();
  if (S.als.getStore()) return run(p, text, params);
  const r = await exclusive(() => run(p, text, params));
  scheduleFlush();
  return r;
}

/**
 * A transaction holding the connection for fn and everything it calls. A
 * transaction opened inside one is part of it (its begin / commit ignored).
 */
export async function sheetTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const p = await engine();
  const inner = S.als.getStore();
  const client = makeClient(p);
  if (inner) return fn(client);
  const out = await exclusive(() =>
    S.als.run({ depth: 1 }, async () => {
      await p.query("begin");
      try {
        const r = await fn(client);
        await p.query("commit");
        return r;
      } catch (err) {
        await p.query("rollback").catch(() => undefined);
        throw err;
      }
    }),
  );
  scheduleFlush();
  return out;
}

/** A client whose begin / commit / rollback are the surrounding sheetTx's to give. */
function makeClient(p: PGlite): PoolClient {
  const c = {
    query: (text: unknown, params?: unknown[]) => {
      const sql = typeof text === "string" ? text : (text as { text: string }).text;
      const values = params ?? (typeof text === "object" ? (text as { values?: unknown[] }).values : undefined);
      if (TX_WORD.test(sql)) return Promise.resolve(toResult({ rows: [], fields: [], affectedRows: 0 }));
      return run(p, sql, values);
    },
    release: () => undefined,
  };
  return c as unknown as PoolClient;
}

/**
 * A pg Pool over the sheets. connect() outside sheetTx (a caller writing its
 * own begin … commit) holds the connection until release().
 */
export function sheetPool(): Pool {
  return {
    query: (text: unknown, params?: unknown[]) => {
      const sql = typeof text === "string" ? text : (text as { text: string }).text;
      const values = params ?? (typeof text === "object" ? (text as { values?: unknown[] }).values : undefined);
      return poolQuery(sql, values);
    },
    connect: async () => {
      const p = await engine();
      if (S.als.getStore()) return makeClient(p);
      let free!: () => void;
      const prev = S.held;
      S.held = new Promise((r) => (free = r));
      await prev;
      let done = false;
      const client = {
        query: (text: unknown, params?: unknown[]) => {
          const sql = typeof text === "string" ? text : (text as { text: string }).text;
          const values = params ?? (typeof text === "object" ? (text as { values?: unknown[] }).values : undefined);
          return run(p, sql, values);
        },
        release: () => {
          if (done) return;
          done = true;
          free();
          scheduleFlush();
        },
      };
      return client as unknown as PoolClient;
    },
    end: async () => undefined,
  } as unknown as Pool;
}

/* ---------------------------------------------------------------- load */

type Column = { name: string; type: string; nullable: boolean; hasDefault: boolean; isArray: boolean; isJson: boolean; isText: boolean; seq: string | null };

async function columns(p: PGlite, table: string): Promise<Column[]> {
  const { rows } = await p.query<{ column_name: string; data_type: string; udt_name: string; is_nullable: string; column_default: string | null }>(
    `select column_name, data_type, udt_name, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name = $1 order by ordinal_position`,
    [table],
  );
  return rows.map((r) => ({
    name: r.column_name,
    type: r.data_type,
    nullable: r.is_nullable === "YES",
    hasDefault: r.column_default !== null,
    isArray: r.data_type === "ARRAY",
    isJson: r.udt_name === "jsonb" || r.udt_name === "json",
    isText: r.udt_name === "text" || r.udt_name === "varchar" || r.udt_name === "bpchar",
    seq: /^nextval\('([^']+)'/.exec(r.column_default ?? "")?.[1] ?? null,
  }));
}

async function primaryKey(p: PGlite, table: string): Promise<string[]> {
  const { rows } = await p.query<{ attname: string }>(
    `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey::int2[], a.attnum)`,
    [table],
  );
  return rows.map((r) => r.attname);
}

function parsed(v: unknown, c: Column): unknown {
  /* a JSON column that may not be null: an empty cell was the empty string
     (written before JSON columns were written as JSON text) */
  if ((v === "" || v === null || v === undefined) && c.isJson && !c.nullable && !c.hasDefault) return "";
  if (v === "" || v === null || v === undefined) return undefined;
  if (c.isArray || c.isJson) {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return c.isJson ? v : [v];
    }
  }
  if (c.type === "boolean") return v === true || v === "TRUE" || v === "true";
  if (c.isText) return String(v);
  return v;
}

const pkOf = (row: Row, pk: string[]) => JSON.stringify(pk.map((k) => (row[k] === null || row[k] === undefined ? null : String(row[k]))));

/** A tab's rows: the header, then each row with its place. */
async function readTab(place: Place): Promise<{ header: string[]; rows: { at: number; values: unknown[] }[] } | null> {
  try {
    const r = await sheetsWrite<{ values?: unknown[][] }>(
      place.sheetId,
      `/values/${encodeURIComponent(a1(place.tab))}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
      key(),
      undefined,
      "GET",
    );
    const values = r.values ?? [];
    const header = (values[0] ?? []).map((h) => String(h));
    return { header, rows: values.slice(1).map((v, i) => ({ at: i + 2, values: v })).filter((x) => x.values.some((c) => c !== "" && c !== null)) };
  } catch (err) {
    if (err instanceof Error && /400/.test(err.message)) return null; // no such tab yet
    throw err;
  }
}

/** Tables the code just created that are in a sheet and not loaded: fill them, then run the schema again on them. */
async function loadNew(p: PGlite, schemaText: string): Promise<void> {
  const { rows } = await p.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'");
  const fresh = rows.map((r) => r.tablename).filter((t) => PLACES.has(t) && !S.tables.has(t) && !S.loading.has(t));
  if (!fresh.length) return;
  fresh.forEach((t) => S.loading.add(t));
  try {
    await p.exec("set session_replication_role = replica");
    for (const t of fresh) await loadTable(p, t);
  } finally {
    await p.exec("set session_replication_role = origin");
    fresh.forEach((t) => S.loading.delete(t));
  }
  for (const t of fresh) await p.exec(`create trigger _sheet_track after insert or update or delete on ${t} for each row execute function _sheet_track()`);
  /* the schema again, on the real rows: what has run is skipped by its own marker */
  await p.exec(schemaText);
  scheduleOverviews();
}

async function loadTable(p: PGlite, table: string): Promise<void> {
  const place = PLACES.get(table)!;
  const cols = await columns(p, table);
  const pk = await primaryKey(p, table);
  const tab = await readTab(place);
  await p.exec(`delete from ${table}`);
  /* the header speaks in headings (lib/sheetLabels.ts); the code, in column names */
  const header = tab?.header.length ? tab.header.map(columnOf) : cols.map((c) => c.name);
  const state: TableState = { place, header, rows: new Map(), pk, json: new Set(cols.filter((c) => c.isJson).map((c) => c.name)) };
  if (tab?.header.length && tab.header.some((h, i) => h !== labelOf(header[i])))
    await sheetsWrite(place.sheetId, `/values/${encodeURIComponent(`${a1(place.tab)}!A1`)}?valueInputOption=RAW`, key(), { values: [header.map(labelOf)] }, "PUT");
  if (tab) {
    const byName = new Map(cols.map((c) => [c.name, c]));
    /* rows grouped by which columns they carry, so a missing value takes the column's default */
    const groups = new Map<string, Row[]>();
    for (const r of tab.rows) {
      const row: Row = {};
      state.header.forEach((h, i) => {
        const c = byName.get(h);
        if (!c) return;
        const v = parsed(r.values[i], c);
        if (v !== undefined) row[h] = v;
        else if (!c.nullable && !c.hasDefault && c.isText) row[h] = "";
      });
      if (pk.some((k) => row[k] === undefined)) continue;
      state.rows.set(pkOf(row, pk), r.at);
      const sig = Object.keys(row).join(",");
      (groups.get(sig) ?? groups.set(sig, []).get(sig)!).push(row);
    }
    for (const [sig, list] of groups) {
      const names = sig.split(",").map((n) => `"${n}"`).join(", ");
      for (let i = 0; i < list.length; i += 500) {
        await p.query(`insert into ${table} (${names}) select ${names} from json_populate_recordset(null::${table}, $1::json) on conflict do nothing`, [
          JSON.stringify(list.slice(i, i + 500)),
        ]);
      }
    }
  }
  for (const c of cols)
    if (c.seq) await p.query(`select setval($1, greatest((select max("${c.name}") from ${table}), 0) + 1, false)`, [c.seq]);
  S.tables.set(table, state);
  console.log(`[sheet-store] ${table}: ${state.rows.size} rows from "${place.tab}"`);
}

/* ---------------------------------------------------------------- flush */


function scheduleFlush(delay = FLUSH_MS): void {
  if (S.flushTimer) return;
  S.flushTimer = setTimeout(() => {
    S.flushTimer = null;
    void flushNow().catch((err) => {
      console.error("[sheet-store] flush failed, will retry:", err instanceof Error ? err.message : err);
      scheduleFlush(RETRY_MS);
    });
  }, delay);
  S.flushTimer.unref?.();
}

type Change = { id: number; tbl: string; op: string; old: Row | null; new: Row | null };

/** Everything changed so far, to the sheets. Waits for a flush already running. */
export async function flushNow(): Promise<void> {
  while (S.flushing) await S.flushing.catch(() => undefined);
  if (!S.pg) return;
  S.flushing = (async () => {
    const p = S.pg!;
    /* taken under the connection, so no transaction is half seen */
    const changes = await exclusive(async () => (await p.query<Change>("select id, tbl, op, old, new from _sheet_changes order by id")).rows);
    if (!changes.length) return;
    await writeChanges(changes);
    await exclusive(() => p.query("delete from _sheet_changes where id <= $1", [changes[changes.length - 1].id]));
  })();
  try {
    await S.flushing;
  } finally {
    S.flushing = null;
  }
}

type Final = { before: Row | null; after: Row | null };

async function writeChanges(changes: Change[]): Promise<void> {
  /* per table, per row: its state before the first change and after the last */
  const byTable = new Map<string, Map<string, Final>>();
  for (const ch of changes) {
    const st = S.tables.get(ch.tbl);
    if (!st) continue;
    const m = byTable.get(ch.tbl) ?? byTable.set(ch.tbl, new Map()).get(ch.tbl)!;
    const touch = (row: Row, after: Row | null, before: Row | null) => {
      const k = pkOf(row, st.pk);
      const f = m.get(k);
      if (f) f.after = after;
      else m.set(k, { before, after });
    };
    if (ch.op === "INSERT") touch(ch.new!, ch.new, null);
    else if (ch.op === "DELETE") touch(ch.old!, null, ch.old);
    else if (pkOf(ch.old!, st.pk) === pkOf(ch.new!, st.pk)) touch(ch.new!, ch.new, ch.old);
    else {
      touch(ch.old!, null, ch.old);
      touch(ch.new!, ch.new, null);
    }
  }

  const k = key();
  type Write = { range: string; values: (string | number | boolean)[][] };
  const writes = new Map<string, Write[]>(); // sheetId → value writes
  const appends: { st: TableState; table: string; rows: Row[]; keys: string[] }[] = [];

  for (const [table, finals] of byTable) {
    const st = S.tables.get(table)!;
    const w = writes.get(st.place.sheetId) ?? writes.set(st.place.sheetId, []).get(st.place.sheetId)!;
    const newRows: Row[] = [];
    const newKeys: string[] = [];
    for (const [pkKey, f] of finals) {
      const at = st.rows.get(pkKey);
      const row = f.after;
      if (row) for (const col of Object.keys(row)) if (!st.header.includes(col)) addColumn(st, col, w);
      if (!row) {
        if (at) {
          w.push({ range: `${a1(st.place.tab)}!A${at}:${colName(st.header.length)}${at}`, values: [st.header.map(() => "")] });
          st.rows.delete(pkKey);
        }
      } else if (at) {
        for (const [i, col] of st.header.entries()) {
          const before = f.before ? cell(f.before[col], st.json.has(col)).value : undefined;
          const now = cell(row[col], st.json.has(col)).value;
          if (f.before && before === now) continue;
          w.push({ range: `${a1(st.place.tab)}!${colName(i + 1)}${at}`, values: [[now]] });
        }
      } else {
        newRows.push(row);
        newKeys.push(pkKey);
      }
    }
    if (newRows.length) appends.push({ st, table, rows: newRows, keys: newKeys });
  }

  for (const [sheetId, list] of writes) {
    if (!list.length) continue;
    await ensureColumns(sheetId, k);
    for (let i = 0; i < list.length; i += 2_000)
      await sheetsWrite(sheetId, "/values:batchUpdate", k, { valueInputOption: "RAW", data: list.slice(i, i + 2_000) });
  }
  for (const a of appends) {
    await ensureTab(a.st, k);
    const r = await sheetsWrite<{ updates?: { updatedRange?: string } }>(
      a.st.place.sheetId,
      `/values/${encodeURIComponent(`${a1(a.st.place.tab)}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      k,
      { values: a.rows.map((row) => a.st.header.map((h) => cell(row[h], a.st.json.has(h)).value)) },
    );
    const first = Number(/![A-Z]+(\d+)/.exec(r.updates?.updatedRange ?? "")?.[1] ?? NaN);
    if (Number.isFinite(first)) a.keys.forEach((pkKey, i) => a.st.rows.set(pkKey, first + i));
  }
}

const colName = (n: number): string => {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/* a column the table gained since its tab was written: added to the header */
function addColumn(st: TableState, col: string, w: { range: string; values: (string | number | boolean)[][] }[]): void {
  st.header.push(col);
  S.widen.add(st.place.sheetId);
  w.push({ range: `${a1(st.place.tab)}!${colName(st.header.length)}1`, values: [[labelOf(col)]] });
}

/** Grow every tab of the spreadsheet to its header's width before writing past it. */
async function ensureColumns(sheetId: string, k: string): Promise<void> {
  if (!S.widen.has(sheetId)) return;
  const meta = await sheetsWrite<{ sheets?: { properties: { sheetId: number; title: string; gridProperties: { columnCount: number } } }[] }>(
    sheetId,
    "?fields=sheets.properties",
    k,
    undefined,
    "GET",
  );
  const requests = [];
  for (const st of S.tables.values()) {
    if (st.place.sheetId !== sheetId) continue;
    const s = meta.sheets?.find((x) => x.properties.title === st.place.tab);
    if (s && s.properties.gridProperties.columnCount < st.header.length)
      requests.push({ appendDimension: { sheetId: s.properties.sheetId, dimension: "COLUMNS", length: st.header.length - s.properties.gridProperties.columnCount } });
  }
  if (requests.length) await sheetsWrite(sheetId, ":batchUpdate", k, { requests });
  S.widen.delete(sheetId);
}

/** A table that had no tab: the tab, with its header. */
async function ensureTab(st: TableState, k: string): Promise<void> {
  const id = `${st.place.sheetId}/${st.place.tab}`;
  if (S.made.has(id) || st.rows.size) return S.made.add(id), undefined;
  const meta = await sheetsWrite<{ sheets?: { properties: { title: string } }[] }>(st.place.sheetId, "?fields=sheets.properties.title", k, undefined, "GET");
  if (!meta.sheets?.some((s) => s.properties.title === st.place.tab)) {
    await sheetsWrite(st.place.sheetId, ":batchUpdate", k, {
      requests: [{ addSheet: { properties: { title: st.place.tab, gridProperties: { rowCount: 100, columnCount: Math.max(st.header.length, 5), frozenRowCount: 1 } } } }],
    });
    await sheetsWrite(st.place.sheetId, `/values/${encodeURIComponent(`${a1(st.place.tab)}!A1`)}?valueInputOption=RAW`, k, { values: [st.header.map(labelOf)] }, "PUT");
  }
  S.made.add(id);
}

/* ---------------------------------------------------------------- Tổng quan */

const OVERVIEW = "Tổng quan";
const OVERVIEW_MS = 60 * 60 * 1000;
let overviewTimer: NodeJS.Timeout | null = null;

/**
 * Each spreadsheet's Tổng quan tab: its tabs and how many rows each holds,
 * as of now. Written once the tables are loaded, then every hour.
 */
async function writeOverviews(): Promise<void> {
  const k = key();
  const when = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
  for (const w of WORKFLOWS) {
    const rows = w.tables.flatMap((t) => {
      const st = S.tables.get(t.table);
      return st ? [[t.tab, st.rows.size]] : [];
    });
    if (!rows.length) continue;
    const range = encodeURIComponent(a1(OVERVIEW));
    await sheetsWrite(w.sheetId, `/values/${range}:clear`, k, {}).catch(() => undefined);
    await sheetsWrite(
      w.sheetId,
      `/values/${encodeURIComponent(`${a1(OVERVIEW)}!A1`)}?valueInputOption=RAW`,
      k,
      {
        values: [
          ["Workflow", w.label],
          ["Nơi lưu dữ liệu", "Google Sheets — các tab trong file này"],
          ["Cập nhật lúc (giờ VN)", when],
          [],
          ["Tab", "Số dòng"],
          ...rows,
        ],
      },
      "PUT",
    ).catch((err) => console.error("[sheet-store] Tổng quan not written:", err instanceof Error ? err.message : err));
  }
}

function scheduleOverviews(): void {
  if (overviewTimer) return;
  overviewTimer = setTimeout(function tick() {
    void writeOverviews().finally(() => {
      overviewTimer = setTimeout(tick, OVERVIEW_MS);
      overviewTimer.unref?.();
    });
  }, 60_000);
  overviewTimer.unref?.();
}

/** What the store holds, for a status line. */
export function sheetStoreStatus() {
  return {
    mode: sheetMode() ? "sheets" : "postgres",
    tables: [...S.tables.entries()].map(([t, s]) => ({ table: t, tab: s.place.tab, rows: s.rows.size })),
    pendingFlush: S.flushTimer !== null || S.flushing !== null,
  };
}
