import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

import { Pool, types, type PoolClient } from "pg";
import { databaseUrl } from "@/lib/db";
import { UpsellError } from "./types";
import { sheetMode, sheetPool, sheetTx } from "@/lib/sheetStore";

/* ==========================================================================
   Upsell's own pool, against the same database as everything else.

   POSTGRES ONLY. The rest of the app also runs on a JSON file, and this module
   deliberately does not: its state machine leans on row locks and partial
   unique indexes, and a second implementation of every rule would be a second
   place for "sync never overwrites a review decision" to quietly stop being
   true. Without a database the admin screen says so and the API answers 503.

   ITS OWN POOL, NOT THE REPO'S, so the type parsers below cannot change what
   any existing query gets back. `pg.types` is global; a pool's `types` is not.
   ========================================================================== */

/* Timestamps as ISO 8601 UTC strings, numerics and counts as numbers — the
   API speaks JSON, and a Date or a "12.50" string would leak straight into it.

   SECONDS, NO MILLISECONDS: `2026-10-12T03:00:00Z`, exactly what bpu_ops.py's
   `iso()` writes. The script compares `last_reply_at` as a string to decide
   whether a reply is new; `…:00.000Z` against `…:00Z` would send the same
   reply to classification on every run. */
const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const parsers: Record<number, (v: string) => unknown> = {
  1184: (v) => isoSeconds(new Date(v)), // timestamptz
  1114: (v) => isoSeconds(new Date(`${v}Z`)), // timestamp
  1700: (v) => Number(v), // numeric
  20: (v) => Number(v), // int8 (count(*))
};
const typeOverrides = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    parsers[oid] ?? types.getTypeParser(oid, format ?? "text")) as typeof types.getTypeParser,
};

let pool: Pool | null = null;
let ensured: Promise<void> | null = null;

export function hasUpsellDatabase(): boolean {
  return sheetMode() || databaseUrl() !== null;
}

function getPool(): Pool {
  /* UPSELL_STORE=sheets: Google Sheets, through an in-memory Postgres (lib/sheetStore.ts) */
  if (sheetMode()) return (pool ??= sheetPool());
  const url = databaseUrl();
  if (!url) throw new UpsellError("Upsell Build Pages needs Postgres — set DATABASE_URL.", 503);
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
      max: 4,
      idleTimeoutMillis: 10_000,
      types: typeOverrides,
    });
  }
  return pool;
}

const SCHEMA = `
create table if not exists upsell_installs (
  store_domain      text primary key,
  installed_at      timestamptz,
  store_name        text,
  email             text,
  phone             text,
  country           text,
  timezone          text,
  shopify_plan      text,
  pf_plan           text,
  app_status        text,
  onboarding_intent text,
  storefront        text,
  product_count     text,
  category_hint     text,
  email_type        text,
  lead_score        numeric,
  score_reasons     text,
  lead              boolean not null default false,
  skip_reason       text,
  rechecked         boolean not null default false,
  synced_at         timestamptz
);
create index if not exists upsell_installs_installed on upsell_installs (installed_at desc);

create table if not exists upsell_leads (
  lead_id            text primary key,
  store_domain       text not null,
  store_name         text,
  email              text,
  phone              text,
  country            text,
  timezone           text,
  shopify_plan       text,
  lead_score         numeric,
  score_reasons      text,
  category_hint      text,
  onboarding_intent  text,
  product_count      text,
  "group"            text not null default 'test',
  status             text not null default 'new',
  pic                text,
  priority           text not null default 'normal',
  error              text,
  build_started_at   timestamptz,
  built_at           timestamptz,
  page1_type         text,
  page2_type         text,
  rebuild_note       text,
  rebuild_page_types text[],
  rebuild_count      int not null default 0,
  build_note         text,
  build_timeouts     int not null default 0,
  reviewed_by        text,
  reviewed_at        timestamptz,
  review_note        text,
  reject_reason      text,
  sent_at            timestamptz,
  crisp_session      text,
  ticket_link        text,
  plan_at_send       text,
  price_at_send      numeric,
  pages_at_send      int,
  published_at_send  int,
  message_read       boolean,
  replied            boolean,
  last_reply_at      timestamptz,
  last_reply_text    text,
  sentiment          text,
  feedback_summary   text,
  wants_changes      boolean,
  followup1_at       timestamptz,
  followup2_at       timestamptz,
  review_asked_at    timestamptz,
  reviewed_app       boolean,
  current_plan       text,
  current_price      numeric,
  pages_now          int,
  published_now      int,
  used_page          boolean,
  upgraded           boolean,
  upgraded_at        timestamptz,
  upgraded_to        text,
  mrr_added          numeric,
  app_status         text,
  uninstalled_at     timestamptz,
  internal_notes     text,
  last_synced_at     timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index if not exists upsell_leads_domain on upsell_leads (store_domain);
create index if not exists upsell_leads_status on upsell_leads (status, created_at);

create table if not exists upsell_designs (
  id              text primary key,
  lead_id         text not null unique references upsell_leads (lead_id) on delete cascade,
  version         int not null default 1,
  category        text,
  language        text,
  expires_at      timestamptz,
  files_purged_at timestamptz,
  created_at      timestamptz not null default now()
);

create table if not exists upsell_pages (
  design_id    text not null references upsell_designs (id) on delete cascade,
  version      int not null,
  slot         int not null check (slot in (1, 2)),
  type         text not null,
  title        text,
  html_path    text,
  pagefly_path text,
  thumb_path   text,
  size_bytes   bigint,
  created_at   timestamptz not null default now(),
  primary key (design_id, version, slot)
);

create table if not exists upsell_messages (
  id          text primary key,
  lead_id     text not null references upsell_leads (lead_id) on delete cascade,
  kind        text not null,
  content     text not null,
  status      text not null default 'pending_review',
  send_mode   text not null default 'window',
  created_by  text not null,
  approved_by text,
  approved_at timestamptz,
  sent_at     timestamptz,
  error       text,
  created_at  timestamptz not null default now()
);
/* One of each kind per lead — except custom, which an admin writes as often as
   a conversation needs. Enforced here so two overlapping script runs cannot
   both draft the same follow-up. */
create unique index if not exists upsell_messages_one_per_kind
  on upsell_messages (lead_id, kind) where kind <> 'custom';
create index if not exists upsell_messages_status on upsell_messages (status, created_at);
/* How many times the script reported this message failed, and when it last
   did. A retry (approve again) keeps the count, so "Lỗi nhiều lần" survives it. */
alter table upsell_messages add column if not exists attempts int not null default 0;
alter table upsell_messages add column if not exists failed_at timestamptz;
alter table upsell_messages add column if not exists claimed_until timestamptz;
alter table upsell_messages add column if not exists claims int not null default 0;
/* An admin's own mark that the customer was also contacted on WhatsApp —
   sent from a phone, outside this system, so only a person can say so. */
alter table upsell_leads add column if not exists whatsapp_sent_at timestamptz;
alter table upsell_leads add column if not exists whatsapp_sent_by text;
/* Or the opposite mark: this customer is not one to message on WhatsApp. */
alter table upsell_leads add column if not exists whatsapp_skipped_at timestamptz;
alter table upsell_leads add column if not exists whatsapp_skipped_by text;
/* An admin's mark on an upgraded lead: whether it was submitted as an upsell
   (submitted / not_submitted; null = not decided yet). */
alter table upsell_leads add column if not exists submit_state text;
alter table upsell_leads add column if not exists submit_at timestamptz;
alter table upsell_leads add column if not exists submit_by text;
/* "Đã kiểm tra" on a customer's reply. A reply newer than the check is
   unchecked again — no flag to reset. */
alter table upsell_leads add column if not exists reply_checked_at timestamptz;
alter table upsell_leads add column if not exists reply_checked_by text;
/* Pages built for a store whose storefront was password-protected: no real
   products could be read, so they carry example products and photos, and the
   messages must not say "built with your own products". */
alter table upsell_designs add column if not exists sample boolean not null default false;

create table if not exists upsell_events (
  id         bigserial primary key,
  lead_id    text,
  design_id  text,
  type       text not null,
  actor      text not null,
  page_slot  int,
  rating     int,
  comment    text,
  detail     jsonb,
  visitor_id text,
  ip_hash    text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists upsell_events_lead on upsell_events (lead_id, created_at);
create index if not exists upsell_events_design on upsell_events (design_id, type);
create index if not exists upsell_events_created on upsell_events (created_at desc);

create table if not exists upsell_settings (
  key        text primary key,
  value      jsonb,
  updated_at timestamptz not null default now()
);
/* Once, on 2026-10-29: the follow-ups come sooner — 24 and 48 hours, not 48
   and 96; the download reminder 12 hours after the first view, not 24. */
do $$
begin
  if not exists (select 1 from upsell_settings where key = '_once_hours_20261029') then
    insert into upsell_settings (key, value) values ('_once_hours_20261029', 'true'::jsonb);
    update upsell_settings set value = '24'::jsonb, updated_at = now() where key = 'followup1_hours';
    update upsell_settings set value = '48'::jsonb, updated_at = now() where key = 'followup2_hours';
    update upsell_settings set value = '12'::jsonb, updated_at = now() where key = 'view_reminder_hours';
  end if;
end $$;
`;

async function ensureSchema(p: Pool): Promise<void> {
  /* Once per process. Concurrent first requests share the one promise, and a
     failure clears it so the next request tries again rather than every
     request failing for the life of the process. */
  if (!ensured) {
    ensured = p.query(SCHEMA).then(
      () => refreshUnsentFirstMessages(p),
      (err) => {
        ensured = null;
        throw err;
      },
    );
  }
  return ensured;
}

/* The first message's closing paragraph, as the template had it before, and
   as it is now (see DEFAULT_INITIAL_TEMPLATE in common.ts). */
const OLD_CLOSINGS = [
  "Feel free to customize these pages in the PageFly editor to make them your own. If you have any questions, just reply here.",
  "Want a different style or another page type? Just reply here and I will rebuild it for you.",
  /* The closing as it first was, before its key words were bolded. */
  "Feel free to customize these pages in the PageFly editor to make them your own.\n\n" +
    "We also offer complimentary editing services for these two pages of yours. " +
    "(Please note that this is a free editing service, available for a limited period of 15 days from the date of submission.)\n\n" +
    "If you need any assistance, simply reply to this message.",
  /* …and as it was bolded, before the two names were capitalised. */
  "Feel free to customize these pages in the PageFly editor to make them your own.\n\n" +
    "We also offer **complimentary editing** services for these two pages of yours.\n" +
    "(Please note that this is a **free editing** service, available for a limited period of **15 days** from the date of submission.)\n\n" +
    "If you need any assistance, simply reply to this message.",
  /* …and with 15 days, before the free editing became 3. */
  "Feel free to customize these pages in the PageFly editor to make them your own.\n\n" +
    "We also offer **Complimentary Editing** services for these two pages of yours.\n" +
    "(Please note that this is a **Free Editing** service, available for a limited period of **15 days** from the date of submission.)\n\n" +
    "If you need any assistance, simply reply to this message.",
];
export const NEW_CLOSING =
  "Feel free to customize these pages in the PageFly editor to make them your own.\n\n" +
  "We also offer **Complimentary Editing** services for these two pages of yours.\n" +
  "(Please note that this is a **Free Editing** service, available for a limited period of **3 days** from the date of submission.)\n\n" +
  "If you need any assistance, simply reply to this message.";

/** First messages written from the old template and not sent yet — drafts,
    waiting, failed — get the new closing paragraph, and so does a saved
    template that still has the old one. Only that exact sentence changes, so
    an admin's other edits stay. SENT MESSAGES ARE NEVER TOUCHED: they are the
    record of what the customer received. Idempotent: once replaced, the old
    sentence is not there to match. */
async function refreshUnsentFirstMessages(p: Pool): Promise<void> {
  for (const old of OLD_CLOSINGS) {
    await p.query(
      `update upsell_messages set content = replace(content, $1, $2)
        where kind = 'initial' and status in ('pending_review', 'approved', 'failed') and position($1 in content) > 0`,
      [old, NEW_CLOSING],
    );
    await p.query(
      `update upsell_settings set value = to_jsonb(replace(value #>> '{}', $1, $2)), updated_at = now()
        where key = 'initial_message_template' and position($1 in value #>> '{}') > 0`,
      [old, NEW_CLOSING],
    );
  }
}

export type Db = Pick<PoolClient, "query">;

export async function db(): Promise<Pool> {
  const p = getPool();
  await ensureSchema(p);
  if (sheetMode()) await warmAll();
  return p;
}

/* On the sheets store a table exists only once its workflow's schema has run,
   and a query from elsewhere (the badges, the notifications) may come first:
   every upsell's schema runs on the first use of any. */
const warming = new AsyncLocalStorage<true>();
let warmed: Promise<void> | null = null;
async function warmAll(): Promise<void> {
  if (warming.getStore()) return;
  warmed ??= warming.run(true, async () => {
    const mods = await Promise.all([
      import("@/lib/ursp/db"),
      import("@/lib/rso/db"),
      import("@/lib/nff/db"),
      import("@/lib/ucp2/db"),
      import("@/lib/storeSetUpsell/db"),
      import("@/lib/reports/store"),
      import("@/lib/stoplist"),
      import("@/lib/globalStop"),
      import("@/lib/saleSheet"),
    ]);
    for (const m of mods) await m.db();
  }).catch((err) => {
    warmed = null;
    throw err;
  });
  await warmed;
}

/** Run `fn` in one transaction. Every state change goes through here, so a
    status and the event recording it are written together or not at all. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return transaction(await db(), fn);
}

/** `fn` in one transaction on `p` — every workflow's tx helper. On the sheets
    store, the transaction also holds its one connection for all fn calls. */
export async function transaction<T>(p: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  if (sheetMode()) return sheetTx(fn);
  const c = await p.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (err) {
    await c.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** For tests: drop the pool so the next call reconnects with fresh env. */
export async function closeUpsellPool(): Promise<void> {
  const p = pool;
  pool = null;
  ensured = null;
  await p?.end();
}
