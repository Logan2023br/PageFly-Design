import "server-only";
import type { Pool } from "pg";
import { db as upsellDb } from "@/lib/upsell/db";
import { readSheetValues, sheetTabTitle } from "@/lib/sheet";
import { normalizeDomain } from "@/lib/storeForm";
import { segmentContacts } from "@/lib/storeSetUpsell/clients";

/* ==========================================================================
   Stop email for EVERY upsell — the stores no message of ours ever goes to.

   Three sources, each read on its own:
     sheet    "Ticket data tracking" → tab Unsubscribe: Store URL (B) and
              Customer Email (C) of everyone who asked us to stop. Read with
              the service account the other sheets use (URSP_SHEET_SA_JSON),
              so the sheet must be shared with it as Viewer.
     crisp    every conversation carrying the segment "stop-email": its
              email, and any *.myshopify.com in its data.
     badreview the Bad review sheet (one tab, by gid): customers who left
              PageFly a bad review. Its columns are not fixed, so every cell
              is scanned: any email, any *.myshopify.com, and any domain in a
              column headed store / shop / domain / url / website. Read with
              the same service account (shared with it as Viewer).

   AN EMAIL STOPS ITS STORE. Every section keeps the store and email it would
   write to (ssu_customers, ursp_targets, nff_targets, rso_targets,
   upsell_leads, ucp2_rows), so an email on either source stops each store
   any section has under that email. What comes out is a set of domains, and
   lib/stoplist.ts adds it to every section's own list — so each section's
   existing Stop email checks (take-in, queue, the moment of sending, n8n's
   GET /api/ucp2/rows → stopped) apply it with no change of their own.

   KEPT, NOT ONLY FETCHED. What each source last gave is stored in
   global_stop, and refreshed every 10 minutes. A source that cannot be read
   keeps what it last gave (and says so in global_stop_state, shown on every
   Stop email card), so a Google or Crisp hiccup never lets a stopped store
   through.
   ========================================================================== */

export const GLOBAL_STOP_SHEET_ID = "1rekvRuOUVzN_6AHnur8L2lXzvQbPbdJMXtl2VmbUGww";
const SHEET_RANGE = "Unsubscribe!B2:C";
export const GLOBAL_STOP_SEGMENT = "stop-email";
export const BAD_REVIEW_SHEET_ID = "1G0w06b7C1rKRuowV7E1CwSbh_n9s3CPDWVAKQFOsVpg";
const BAD_REVIEW_GID = 1399801610;
const REFRESH_MS = 10 * 60 * 1000;
/* the resolved set, reused by the many isStopped calls of one run */
const MEMO_MS = 60 * 1000;

const SECTION_TABLES = ["ssu_customers", "ursp_targets", "nff_targets", "rso_targets", "upsell_leads", "ucp2_rows"];

type Source = "sheet" | "crisp" | "badreview";

const SCHEMA = `
create table if not exists global_stop (
  source text not null,
  kind   text not null,
  value  text not null,
  primary key (source, kind, value)
);
create table if not exists global_stop_state (
  source     text primary key,
  ok_at      timestamptz,
  error      text,
  error_at   timestamptz,
  emails     int not null default 0,
  domains    int not null default 0
);
`;

let ensured: Promise<void> | null = null;
export async function db(): Promise<Pool> {
  const p = await upsellDb();
  if (!ensured) {
    ensured = p.query(SCHEMA).then(
      () => undefined,
      (err) => {
        ensured = null;
        throw err;
      },
    );
  }
  await ensured;
  return p;
}

const sa = () => process.env.URSP_SHEET_SA_JSON?.trim() || process.env.GOOGLE_SA_JSON?.trim() || null;

function asDomain(v: string): string | null {
  let d = normalizeDomain(v ?? "");
  if (d && !d.includes(".")) d = `${d}.myshopify.com`;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}
const asEmail = (v: string): string | null => {
  const e = (v ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
};

async function readSheet(): Promise<{ emails: Set<string>; domains: Set<string> }> {
  const key = sa();
  if (!key) throw new Error("Server chưa có service account (URSP_SHEET_SA_JSON)");
  const rows = await readSheetValues(GLOBAL_STOP_SHEET_ID, SHEET_RANGE, key);
  const emails = new Set<string>();
  const domains = new Set<string>();
  const parts = (cell: string) => cell.split(/[\s,;]+/).filter(Boolean);
  for (const [store = "", email = ""] of rows) {
    /* a cell may hold more than one, and a store cell sometimes holds an email */
    for (const part of parts(store)) {
      const e = asEmail(part);
      const d = e ? null : asDomain(part);
      if (e) emails.add(e);
      else if (d) domains.add(d);
    }
    for (const part of parts(email)) {
      const e = asEmail(part);
      if (e) emails.add(e);
    }
  }
  return { emails, domains };
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const MYSHOPIFY_RE = /[a-z0-9][a-z0-9-]*\.myshopify\.com/gi;
const STORE_HEADER = /store|shop|domain|url|website|link/i;

async function readBadReview(): Promise<{ emails: Set<string>; domains: Set<string> }> {
  const key = sa();
  if (!key) throw new Error("Server chưa có service account (URSP_SHEET_SA_JSON)");
  const tab = await sheetTabTitle(BAD_REVIEW_SHEET_ID, BAD_REVIEW_GID, key);
  const rows = await readSheetValues(BAD_REVIEW_SHEET_ID, `'${tab.replace(/'/g, "''")}'!A1:ZZ`, key);
  const emails = new Set<string>();
  const domains = new Set<string>();
  /* the header row may not be the first: the first row with a store-ish heading */
  const headerAt = rows.slice(0, 5).findIndex((r) => r.some((c) => STORE_HEADER.test(c ?? "")));
  const storeCols = new Set(headerAt < 0 ? [] : rows[headerAt].flatMap((c, i) => (STORE_HEADER.test(c ?? "") ? [i] : [])));
  rows.forEach((row, r) => {
    if (r === headerAt) return;
    row.forEach((cell = "", i) => {
      for (const m of cell.match(EMAIL_RE) ?? []) {
        const e = asEmail(m);
        if (e) emails.add(e);
      }
      const noEmails = cell.replace(EMAIL_RE, " ");
      for (const m of noEmails.match(MYSHOPIFY_RE) ?? []) {
        const d = asDomain(m);
        if (d) domains.add(d);
      }
      if (storeCols.has(i))
        for (const part of noEmails.split(/[\s,;]+/).filter(Boolean)) {
          const d = /[a-z]/i.test(part) && part.includes(".") ? asDomain(part) : null;
          if (d) domains.add(d);
        }
    });
  });
  if (!emails.size && !domains.size) throw new Error(`Tab "${tab}" không có email hay store nào`);
  return { emails, domains };
}

async function readCrisp(): Promise<{ emails: Set<string>; domains: Set<string> }> {
  const r = await segmentContacts(GLOBAL_STOP_SEGMENT);
  return { emails: r.emails, domains: r.domains };
}

async function refreshSource(p: Pool, source: Source, read: () => Promise<{ emails: Set<string>; domains: Set<string> }>): Promise<void> {
  try {
    const got = await read();
    const c = await p.connect();
    try {
      await c.query("begin");
      await c.query("delete from global_stop where source = $1", [source]);
      const kinds: [string, Set<string>][] = [
        ["email", got.emails],
        ["domain", got.domains],
      ];
      for (const [kind, values] of kinds)
        if (values.size)
          await c.query(
            "insert into global_stop (source, kind, value) select $1, $2, unnest($3::text[]) on conflict do nothing",
            [source, kind, [...values]],
          );
      await c.query(
        `insert into global_stop_state (source, ok_at, error, error_at, emails, domains) values ($1, now(), null, null, $2, $3)
         on conflict (source) do update set ok_at = now(), error = null, error_at = null, emails = $2, domains = $3`,
        [source, got.emails.size, got.domains.size],
      );
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => {});
      throw err;
    } finally {
      c.release();
    }
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    console.error(`[global-stop] ${source} not refreshed, keeping what it last gave:`, msg);
    await p
      .query(
        `insert into global_stop_state (source, error, error_at) values ($1, $2, now())
         on conflict (source) do update set error = $2, error_at = now()`,
        [source, msg],
      )
      .catch(() => {});
  }
}

let lastRefresh = 0;
let refreshing: Promise<void> | null = null;

/** Every source again, at most every 10 minutes (sooner with force); one at a time. */
export async function refreshGlobalStop(force = false): Promise<void> {
  if (!force && Date.now() - lastRefresh < REFRESH_MS) return;
  refreshing ??= (async () => {
    try {
      const p = await db();
      await Promise.all([
        refreshSource(p, "sheet", readSheet),
        refreshSource(p, "crisp", readCrisp),
        refreshSource(p, "badreview", readBadReview),
      ]);
      lastRefresh = Date.now();
      memo = null;
    } finally {
      refreshing = null;
    }
  })();
  await refreshing;
}

let memo: { at: number; domains: Set<string> } | null = null;

/** Every store domain stopped for all upsells: the sources' own, and each store any section has under a stopped email. */
export async function globalStoppedDomains(): Promise<Set<string>> {
  await refreshGlobalStop();
  if (memo && Date.now() - memo.at < MEMO_MS) return memo.domains;
  const p = await db();
  const { rows: present } = await p.query<{ t: string }>(
    "select t from unnest($1::text[]) as t where to_regclass('public.' || t) is not null",
    [SECTION_TABLES],
  );
  const viaEmail = present
    .map(({ t }) => `select lower(store_domain) as d from ${t} where lower(trim(email)) in (select value from global_stop where kind = 'email')`)
    .join(" union ");
  const { rows } = await p.query<{ d: string }>(
    `select value as d from global_stop where kind = 'domain'${viaEmail ? ` union ${viaEmail}` : ""}`,
  );
  const domains = new Set(rows.map((r) => r.d).filter(Boolean));
  memo = { at: Date.now(), domains };
  return domains;
}

export type GlobalStopStatus = {
  domains: number;
  sources: { source: Source; ok_at: string | null; error: string | null; error_at: string | null; emails: number; domains: number }[];
};

/** What the Stop email cards show about the shared list. */
export async function globalStopStatus(): Promise<GlobalStopStatus> {
  const domains = (await globalStoppedDomains()).size;
  const { rows } = await (await db()).query<GlobalStopStatus["sources"][number]>(
    "select source, ok_at::text, error, error_at::text, emails, domains from global_stop_state order by source desc",
  );
  return { domains, sources: rows };
}
