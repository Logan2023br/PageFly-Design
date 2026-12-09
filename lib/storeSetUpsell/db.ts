import "server-only";

import type { Pool, PoolClient } from "pg";
import { db as upsellDb, hasUpsellDatabase } from "@/lib/upsell/db";

/* ==========================================================================
   Store set upsell — who picked a Store set template in PageFly, and the
   thank-you / free-editing message we send them on Crisp.

   Same database and pool as Upsell Build Pages (POSTGRES ONLY, for the same
   reasons: row locks and a one-message-per-kind index), its own tables:

     ssu_selections  one row per Mixpanel `select_template` event with a
                     store_set — the raw feed, deduplicated on $insert_id
     ssu_customers   one row per store: what we know of it (Mixpanel, AC2,
                     Crisp) and where its upsell is
     ssu_messages    what we wrote it, and whether it went
     ssu_events      what happened, for the timeline on the screen
     ssu_settings    mode, templates, connections; `_` keys are internal
   ========================================================================== */

export { hasUpsellDatabase as hasStoreSetDatabase };

const SCHEMA = `
create table if not exists ssu_selections (
  id            bigserial primary key,
  insert_id     text not null unique,
  event_time    timestamptz not null,
  store_domain  text,
  email         text,
  store_set     text not null,
  template_id   text,
  template_type text,
  page_type     text,
  min_plan      text,
  is_locked     boolean,
  is_dev_store  boolean,
  source        text,
  country       text,
  region        text,
  city          text,
  browser       text,
  os            text,
  editor_version text,
  distinct_id   text,
  created_at    timestamptz not null default now()
);
create index if not exists ssu_selections_time on ssu_selections (event_time desc);
create index if not exists ssu_selections_store on ssu_selections (store_domain, event_time desc);

create table if not exists ssu_customers (
  store_domain        text primary key,
  email               text,
  store_name          text,
  phone               text,
  country             text,
  city                text,
  timezone            text,
  shopify_plan        text,
  pf_plan             text,
  pf_price            numeric,
  pages               int,
  published           int,
  app_status          text,
  installed_at        timestamptz,
  uninstalled_at      timestamptz,
  is_dev_store        boolean,
  sets                text[] not null default '{}',
  selections          int not null default 0,
  first_selected_at   timestamptz,
  last_selected_at    timestamptz,
  ac2_synced_at       timestamptz,
  crisp_checked_at    timestamptz,
  crisp_conversations int,
  crisp_sessions      jsonb,
  app_review          numeric,
  status              text not null default 'new',
  skip_reason         text,
  crisp_session       text,
  ticket_link         text,
  sent_at             timestamptz,
  delivered_at        timestamptz,
  read_at             timestamptz,
  replied             boolean not null default false,
  last_reply_at       timestamptz,
  last_reply_text     text,
  needs_check         boolean not null default false,
  checked_by          text,
  checked_at          timestamptz,
  review_asked_at     timestamptz,
  reviewed_at         timestamptz,
  price_at_send       numeric,
  pages_at_send       int,
  published_at_send   int,
  upgraded_at         timestamptz,
  upgraded_to         text,
  pages_updated_at    timestamptz,
  tracked_at          timestamptz,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists ssu_customers_status on ssu_customers (status, last_selected_at desc);
create index if not exists ssu_customers_last on ssu_customers (last_selected_at desc);

create table if not exists ssu_messages (
  id           text primary key,
  store_domain text not null references ssu_customers (store_domain) on delete cascade,
  kind         text not null,
  content      text not null,
  status       text not null default 'pending_review',
  created_by   text not null,
  approved_by  text,
  approved_at  timestamptz,
  sent_at      timestamptz,
  error        text,
  attempts     int not null default 0,
  failed_at    timestamptz,
  created_at   timestamptz not null default now()
);
/* Written from the template and not edited since: written again at send time. */
alter table ssu_messages add column if not exists rerender boolean not null default false;
/* approved, but the customer is talking to support: not tried again before this */
alter table ssu_messages add column if not exists defer_until timestamptz;
/* the same message sent again from someone's phone on WhatsApp, marked by hand (tab WhatsApp) */
alter table ssu_messages add column if not exists whatsapp_sent_at timestamptz;
alter table ssu_messages add column if not exists whatsapp_sent_by text;
alter table ssu_messages add column if not exists whatsapp_skipped_at timestamptz;
alter table ssu_messages add column if not exists whatsapp_skipped_by text;
/* inapp: the customer's chatbox conversation in the PageFly app; email: one we opened */
alter table ssu_customers add column if not exists crisp_channel text;
/* the plan the thanks found, and the upgrade: from what, to what price, and
   whether its time is AC2's (the charge activated) or when it was noticed */
alter table ssu_customers add column if not exists plan_at_send text;
/* the free-editing days this customer was promised in their thanks */
alter table ssu_customers add column if not exists edit_days_at_send int;
alter table ssu_customers add column if not exists upgraded_from text;
alter table ssu_customers add column if not exists upgraded_price numeric;
alter table ssu_customers add column if not exists upgrade_exact boolean;
-- when the conversation's messages were last read (every 6 hours)
alter table ssu_customers add column if not exists crisp_read_at timestamptz;
-- the store's Shopify App Store review, from AC2 (by domain): stars, when, what they wrote
alter table ssu_customers add column if not exists ac2_review numeric;
alter table ssu_customers add column if not exists ac2_review_at timestamptz;
alter table ssu_customers add column if not exists ac2_review_text text;
update ssu_customers set plan_at_send = 'Free' where plan_at_send is null and sent_at is not null and price_at_send = 0;
update ssu_customers set upgraded_from = coalesce(plan_at_send, case when price_at_send = 0 then 'Free' else '$' || price_at_send end)
 where upgraded_at is not null and upgraded_from is null;
/* everything sent before the in-app choice opened its own conversation */
update ssu_customers set crisp_channel = 'email' where crisp_channel is null and crisp_session is not null;
create unique index if not exists ssu_messages_one_per_kind on ssu_messages (store_domain, kind) where kind <> 'custom';
create index if not exists ssu_messages_status on ssu_messages (status, created_at);

create table if not exists ssu_events (
  id           bigserial primary key,
  store_domain text,
  type         text not null,
  actor        text not null,
  detail       jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists ssu_events_store on ssu_events (store_domain, created_at desc);

create table if not exists ssu_settings (
  key        text primary key,
  value      jsonb,
  updated_at timestamptz not null default now()
);
/* AC2 is read only through n8n now: a token pasted before that goes. */
delete from ssu_settings where key = 'conn:ac2_token';
/* Once, 2026-11-25: the App Store review is read from AC2 now — every store is
   read again on the next refreshes (20 a minute), not only after its 24 hours. */
do $$
begin
  if not exists (select 1 from ssu_settings where key = '_once_ac2_review_20261125') then
    insert into ssu_settings (key, value) values ('_once_ac2_review_20261125', 'true'::jsonb);
    update ssu_customers set ac2_synced_at = null where ac2_review is null;
  end if;
end $$;
/* Once, on 2026-10-26: every message approved by mistake goes back to
   Chờ duyệt, unsent. The marker row keeps it from running again. */
do $$
begin
  if not exists (select 1 from ssu_settings where key = '_once_unapprove_20261026') then
    insert into ssu_settings (key, value) values ('_once_unapprove_20261026', 'true'::jsonb);
    update ssu_customers set status = 'pending_review', updated_at = now()
     where status = 'approved'
       and store_domain in (select store_domain from ssu_messages where status = 'approved' and kind = 'thanks');
    update ssu_messages set status = 'pending_review', approved_at = null, approved_by = null where status = 'approved';
  end if;
end $$;
/* Once, on 2026-10-27: free editing went from 15 days to 3. Who was sent the
   thanks before keeps their 15; the saved settings move to 3 days, reminded
   with 1 left. */
do $$
begin
  if not exists (select 1 from ssu_settings where key = '_once_edit3_20261027') then
    insert into ssu_settings (key, value) values ('_once_edit3_20261027', 'true'::jsonb);
    update ssu_customers set edit_days_at_send = coalesce((select (value #>> '{}')::int from ssu_settings where key = 'edit_days'), 15)
     where sent_at is not null and edit_days_at_send is null;
    update ssu_settings set value = '3'::jsonb, updated_at = now() where key = 'edit_days';
    update ssu_settings set value = '1'::jsonb, updated_at = now() where key = 'edit_reminder_days_left';
  end if;
end $$;
-- the thanks for upgrading is no longer written by the job: drop the ones
-- it wrote that have not gone yet
do $$
begin
  if not exists (select 1 from ssu_settings where key = '_once_noupgrade_20261027') then
    insert into ssu_settings (key, value) values ('_once_noupgrade_20261027', 'true'::jsonb);
    update ssu_messages set status = 'rejected'
     where kind = 'care_upgraded' and status in ('pending_review', 'approved', 'failed');
  end if;
end $$;
/* Once, on 2026-10-29: the care messages come sooner — read and no reply
   after 24 hours, not 48; two messages 24 hours apart, not 48. */
do $$
begin
  if not exists (select 1 from ssu_settings where key = '_once_hours24_20261029') then
    insert into ssu_settings (key, value) values ('_once_hours24_20261029', 'true'::jsonb);
    update ssu_settings set value = '24'::jsonb, updated_at = now() where key in ('care_read_hours', 'care_gap_hours');
  end if;
end $$;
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

export type Db = Pick<PoolClient, "query">;

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const p = await db();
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

export async function logEvent(
  c: Db,
  storeDomain: string | null,
  type: string,
  actor: string,
  detail?: Record<string, unknown> | null,
): Promise<void> {
  await c.query("insert into ssu_events (store_domain, type, actor, detail) values ($1, $2, $3, $4)", [
    storeDomain,
    type,
    actor,
    detail ? JSON.stringify(detail) : null,
  ]);
}

/** For tests: forget the schema check so a fresh database gets it again. */
export function resetStoreSetSchema(): void {
  ensured = null;
}
