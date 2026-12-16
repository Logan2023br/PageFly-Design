/* ==========================================================================
   The upsells on Google Sheets (lib/sheetStore.ts), against a fake Sheets API
   kept in a JSON file — so a second run is the server starting again.

       npx tsx scripts/test-sheet-store.ts

   Run 1: empty sheets → the workflows' tables made, rows written through the
   upsells' own code and plain SQL, flushed: tabs made with headers, rows
   appended, changed cells only, a deleted row blanked.
   Run 2 (same file, a new process): everything read back as it was written —
   timestamps, JSON, arrays, numbers, booleans — ids continue, and a change
   after the restart lands on the same sheet row.
   ========================================================================== */

import { createRequire } from "node:module";
import Module from "node:module";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { columnOf, labelOf } from "../lib/sheetLabels";

const require_ = createRequire(import.meta.url);
const resolve_ = (Module as unknown as { _resolveFilename: (r: string, ...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: unknown })._resolveFilename = function (this: unknown, request: string, ...args: unknown[]) {
  if (request === "server-only") return require_.resolve("./server-only.cjs");
  return resolve_.call(this, request, ...args);
} as never;

const BOOK = process.env.SHEET_TEST_BOOK || "/tmp/sheet-store-test-book.json";
const phase = process.env.SHEET_TEST_PHASE;

if (!phase) {
  /* the driver: two runs of this file, the second a restart */
  if (existsSync(BOOK)) rmSync(BOOK);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "t@x.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  let ok = true;
  for (const p of ["1", "2"]) {
    const r = spawnSync("npx", ["tsx", __filename], { stdio: "inherit", env: { ...process.env, SHEET_TEST_PHASE: p, SHEET_TEST_BOOK: BOOK, URSP_SHEET_SA_JSON: sa } });
    if (r.status !== 0) ok = false;
  }
  console.log(ok ? "\nALL PASSED" : "\nFAILED");
  process.exit(ok ? 0 : 1);
}

for (const k of Object.keys(process.env)) if (/^postgres(ql)?:\/\//.test(process.env[k] ?? "")) delete process.env[k];
delete process.env.DATABASE_URL;
Object.assign(process.env, {
  UPSELL_STORE: "sheets",
  URSP_DISABLE_TIMER: "1",
  UCP2_DISABLE_TIMER: "1",
  SSU_DISABLE_TIMER: "1",
  UPSELL_DISABLE_TIMER: "1",
  REPORTS_DISABLE_TIMER: "1",
});

/* ---------------------------------------------------------------- fake Sheets */

type Grid = unknown[][];
type Book = Record<string, Record<string, Grid>>;
const book: Book = existsSync(BOOK) ? JSON.parse(readFileSync(BOOK, "utf8")) : {};
const save = () => writeFileSync(BOOK, JSON.stringify(book));
let writeCalls = 0;

const colNum = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function parseRange(r: string): { tab: string; row: number; col: number } {
  const m = /^'((?:[^']|'')+)'(?:!([A-Z]+)(\d+)(?::[A-Z]+\d+)?)?$/.exec(r);
  if (!m) throw new Error(`bad range ${r}`);
  return { tab: m[1].replace(/''/g, "'"), row: m[3] ? Number(m[3]) : 1, col: m[2] ? colNum(m[2]) : 1 };
}
function put(g: Grid, row: number, col: number, values: unknown[][]) {
  values.forEach((vals, i) => {
    const r = (g[row - 1 + i] ??= []);
    vals.forEach((v, j) => (r[col - 1 + j] = v));
  });
}
const lastRow = (g: Grid) => {
  for (let i = g.length - 1; i >= 0; i--) if ((g[i] ?? []).some((c) => c !== "" && c !== undefined && c !== null)) return i + 1;
  return 0;
};

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  if (url.host === "oauth2.googleapis.com") return json({ access_token: "tok" });
  if (url.host !== "sheets.googleapis.com") return realFetch(input, init);
  const m = /^\/v4\/spreadsheets\/([^/:?]+)(.*)$/.exec(decodeURIComponent(url.pathname))!;
  const id = m[1];
  const rest = m[2];
  const sheet = (book[id] ??= { Sheet1: [] });
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  if (method !== "GET") writeCalls++;
  if (rest === "" && method === "GET")
    return json({ sheets: Object.keys(sheet).map((title, i) => ({ properties: { sheetId: i + 1, title, gridProperties: { columnCount: 1000, rowCount: 100000 } } })) });
  if (rest === ":batchUpdate") {
    const replies = [];
    for (const r of body.requests) {
      if (r.addSheet) {
        sheet[r.addSheet.properties.title] = [];
        replies.push({ addSheet: { properties: { sheetId: Object.keys(sheet).length } } });
      } else if (r.updateSheetProperties?.properties.title) {
        const old = Object.keys(sheet)[r.updateSheetProperties.properties.sheetId - 1];
        sheet[r.updateSheetProperties.properties.title] = sheet[old];
        delete sheet[old];
        replies.push({});
      } else replies.push({});
    }
    save();
    return json({ replies });
  }
  if (rest === "/values:batchUpdate") {
    for (const d of body.data) {
      const { tab, row, col } = parseRange(d.range);
      if (!sheet[tab]) return json({ error: `no tab ${tab}` }, 400);
      put(sheet[tab], row, col, d.values);
    }
    save();
    return json({});
  }
  const v = /^\/values\/(.+?)(:clear|:append)?$/.exec(rest);
  if (v) {
    const { tab, row, col } = parseRange(v[1]);
    if (!sheet[tab]) return json({ error: `Unable to parse range: ${tab}` }, 400);
    if (v[2] === ":clear") sheet[tab] = [];
    else if (v[2] === ":append") {
      const at = lastRow(sheet[tab]) + 1;
      put(sheet[tab], at, 1, body.values);
      save();
      return json({ updates: { updatedRange: `'${tab}'!A${at}:Z${at + body.values.length - 1}` } });
    } else if (method === "PUT") put(sheet[tab], row, col, body.values);
    else return json({ values: sheet[tab].map((r) => [...(r ?? [])].map((c) => c ?? "")) });
    save();
    return json({});
  }
  return json({ error: `unhandled ${method} ${rest}` }, 400);
}) as typeof fetch;

/* the move is done: these sheets are the store */
const shared = "1iIuyx27MT7cgVVQsw82IpCIgeudQnrsjr_Th3Xge7rI";
book[shared] ??= {};
book[shared]["Nguồn dữ liệu"] = [["Google Sheets"]];
save();

/* ---------------------------------------------------------------- checks */

let failed = 0;
function check(cond: unknown, what: string, extra?: unknown) {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${what}${!cond && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
  if (!cond) failed++;
}

const URSP = "1gcWlQtmHiCd02mptQzOAAk3_igc4hRgrIq71ApGLFMU";
const tab = (id: string, t: string) => book[id]?.[t] ?? [];
const headerOf = (g: Grid) => (g[0] ?? []).map((h) => columnOf(String(h)));
const rowOf = (g: Grid, col: string, val: unknown) => g.findIndex((r, i) => i > 0 && r?.[headerOf(g).indexOf(col)] === val);

async function main() {
  const store = await import("../lib/sheetStore");
  const udb = await import("../lib/upsell/db");
  const ursp = await import("../lib/ursp/db");
  const settings = await import("../lib/ursp/settings");
  const stoplist = await import("../lib/stoplist");

  if (phase === "1") {
    console.log("run 1 — empty sheets");
    const p = await ursp.db();
    const ins = await p.query(
      `insert into ursp_targets (segment, store_domain, email, store_name, status, source, pages_published)
       values ('recap', 'a.myshopify.com', 'a@x.com', 'Shop A', 'pending', $1, 12) returning id, created_at`,
      [JSON.stringify({ k: "v", n: 1 })],
    );
    check(ins.rows[0].id === 1 && /Z$/.test(ins.rows[0].created_at), "insert returns the id and an ISO time", ins.rows[0]);
    await p.query(`insert into ursp_targets (segment, store_domain, status) values ('active', 'b.myshopify.com', 'pending')`);
    await p.query(`insert into ursp_targets (segment, store_domain, status) values ('active', 'gone.myshopify.com', 'pending')`);
    await ursp.tx(async (c) => {
      await c.query("update ursp_targets set status = 'sent', sent_at = now() where store_domain = 'a.myshopify.com'");
      await ursp.logEvent(c, 1, "sent", "test", { via: "crisp" });
      /* a query on the pool from inside the transaction runs in it, never waits */
      const seen = await (await ursp.db()).query("select status from ursp_targets where id = 1");
      check(seen.rows[0].status === "sent", "the pool sees the transaction's own write from inside it");
    });
    await p.query("delete from ursp_targets where store_domain = 'gone.myshopify.com'");
    await settings.saveUrspSettings({ offer_days: 5, recap_template: "", active_subject: "Hello 10" });
    await stoplist.addStopped("ursp", "stop-me.myshopify.com", "test", "admin");
    let rolled = false;
    await ursp.tx(async (c) => {
      await c.query("update ursp_targets set status = 'oops' where id = 2");
      throw new Error("boom");
    }).catch(() => (rolled = true));
    check(rolled && (await p.query("select status from ursp_targets where id = 2")).rows[0].status === "pending", "a failed transaction is rolled back");

    const before = writeCalls;
    await store.flushNow();
    console.log(`  (${writeCalls - before} Sheets write calls for the flush)`);
    const t = tab(URSP, "Danh sách store");
    check(headerOf(t).includes("store_domain") && headerOf(t).includes("sent_at"), "the tab was made with the table's columns as its header", headerOf(t));
    check(t[0].includes("Store (domain)") && t[0].includes("Gửi lúc") && !t[0].includes("store_domain"), "the header is in plain headings, not column names", t[0]);
    const ra = rowOf(t, "store_domain", "a.myshopify.com");
    check(ra > 0 && t[ra][headerOf(t).indexOf("status")] === "sent", "the row was written with its last state (sent)");
    check(JSON.parse(String(t[ra][headerOf(t).indexOf("source")])).k === "v", "JSON stored as JSON text");
    check(rowOf(t, "store_domain", "gone.myshopify.com") === -1, "a row inserted and deleted before the flush never reaches the sheet");
    check(tab(URSP, EVENTS_TAB).length === 2, "the event is in Lịch sử hoạt động", tab(URSP, EVENTS_TAB).length);
    check(tab(URSP, "Cài đặt").some((r) => r?.[0] === "offer_days" && String(r?.[1]) === "5"), "a saved setting is in Cài đặt", tab(URSP, "Cài đặt"));
    const shared2 = tab(shared, "Stop email từng mục");
    check(shared2.some((r) => r?.includes("stop-me.myshopify.com")), "the stop list is in the shared spreadsheet");
    check(!tab(URSP, "Danh sách store").some((r) => r?.includes("oops")), "the rolled-back write never reached the sheet");
  } else {
    console.log("run 2 — the server starts again on the same sheets");
    /* as the first copy wrote it: the header in column names */
    const store0 = tab(URSP, "Danh sách store");
    store0[0] = store0[0].map((h) => columnOf(String(h)));
    /* as the first copy wrote them: a JSON value as a bare cell — an empty string empty, a string unquoted */
    const cfgTab = tab(URSP, "Cài đặt");
    const vcol = headerOf(cfgTab).indexOf("value");
    for (const r of cfgTab.slice(1)) {
      if (r?.[0] === "recap_template") r[vcol] = "";
      if (r?.[0] === "active_subject") r[vcol] = "Hello 10";
    }
    const p = await ursp.db();
    const rows = (await p.query("select * from ursp_targets order by id")).rows;
    check(rows.length === 2, "both rows read back (the deleted one is gone)", rows.map((r) => r.store_domain));
    check(tab(URSP, "Danh sách store")[0][0] === labelOf("id"), "a header in column names is rewritten in headings", tab(URSP, "Danh sách store")[0].slice(0, 3));
    const a = rows.find((r) => r.store_domain === "a.myshopify.com")!;
    check(a.status === "sent" && /Z$/.test(a.sent_at) && a.pages_published === 12, "status, time and number as written", { s: a.status, t: a.sent_at, n: a.pages_published });
    check(a.source?.k === "v" && a.source?.n === 1, "JSON read back as an object", a.source);
    const cfg = await settings.getUrspSettings();
    check(cfg.offer_days === 5, "the saved setting read back");
    check(cfg.recap_template === "" && cfg.active_subject === "Hello 10", "an empty and a plain-text JSON setting, as the first copy wrote them, read back", { t: cfg.recap_template, s: cfg.active_subject });
    check(await stoplist.isStopped("ursp", "stop-me.myshopify.com"), "the stop list read back");
    const ev = (await p.query("select count(*)::int as n from ursp_events")).rows[0].n;
    check(ev === 1, "the event read back once", ev);
    const next = await p.query(`insert into ursp_targets (segment, store_domain, status) values ('active', 'c.myshopify.com', 'pending') returning id`);
    check(next.rows[0].id > 2, "ids continue past the last one kept", next.rows[0].id);
    const t0 = tab(URSP, "Danh sách store");
    const ra = rowOf(t0, "store_domain", "a.myshopify.com");
    await p.query("update ursp_targets set status = 'done', replies = 3 where store_domain = 'a.myshopify.com'");
    const before = writeCalls;
    await store.flushNow();
    const t = tab(URSP, "Danh sách store");
    check(rowOf(t, "store_domain", "a.myshopify.com") === ra && t[ra][headerOf(t).indexOf("status")] === "done", "the change after the restart lands on the same row");
    check(t[ra][headerOf(t).indexOf("replies")] === 3, "a number stays a number");
    check(rowOf(t, "store_domain", "c.myshopify.com") > 0, "the new row is appended");
    check(writeCalls - before <= 8, "one flush: one write per spreadsheet and one append per table", writeCalls - before);
    check(udb.hasUpsellDatabase(), "the upsells see a store without DATABASE_URL");
  }
  console.log(failed ? `\n${failed} FAILED (run ${phase})` : `\nrun ${phase} passed`);
  process.exit(failed ? 1 : 0);
}
const EVENTS_TAB = "Lịch sử hoạt động";
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
