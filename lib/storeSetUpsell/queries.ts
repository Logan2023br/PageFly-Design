import "server-only";

import { db } from "./db";
import { getInternal } from "./settings";
import type { SsuCustomer, SsuMessageKind, SsuEvent, SsuJobState, SsuMessage, SsuSelection } from "./types";

/* ==========================================================================
   What the admin screen reads. Each tab is a filter on ssu_customers (or the
   selection feed, or the message queue); the filters are in the URL.
   ========================================================================== */

export const SSU_TABS = [
  { id: "all", label: "Tất cả khách", where: "true" },
  { id: "stores", label: "Store dùng page sets", where: null },
  { id: "feed", label: "Mỗi lượt click", where: null },
  { id: "messages", label: "Tin nhắn", where: null },
  /* the care messages sent on Crisp, to send again on WhatsApp by hand */
  { id: "whatsapp", label: "WhatsApp", where: null },
  /* reviewed 5★ after using a set: the App Store review AC2 matched to the store, on or after the day
     of its first Select (AC2 gives the day, Vietnam midnight) — or a 5★ Crisp saw after our message */
  {
    id: "reviewed",
    label: "Đã review 5★",
    where:
      "((c.ac2_review >= 5 and c.ac2_review_at >= (date_trunc('day', c.first_selected_at at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh')) or (c.app_review >= 5 and c.reviewed_at is not null))",
  },
  { id: "updated", label: "Đã nâng cấp plan", where: "c.upgraded_at is not null" },
  { id: "pages_updated", label: "Cập nhật page", where: "c.pages_updated_at is not null" },
  { id: "eligible", label: "Đủ điều kiện, chưa gửi", where: "c.status in ('eligible', 'new')" },
  { id: "skipped", label: "Bỏ qua", where: "c.status in ('skipped', 'reviewed')" },
  { id: "settings", label: "Cài đặt", where: null },
] as const;
export type SsuTabId = (typeof SSU_TABS)[number]["id"];

export type SsuFilters = {
  q?: string;
  set?: string;
  from?: string;
  to?: string;
  app?: string;
  status?: string;
  kind?: string;
  /** Tin nhắn: which group of messages, or "replied" */
  group?: string;
  /** Đã gửi: "1" the customer read it, "0" not yet */
  read?: string;
  /** Có phản hồi: the group of the message the reply answers */
  reply?: string;
  /** Có phản hồi: "1" checked, "0" not yet */
  check?: string;
  /** WhatsApp: which part, a key of SSU_WHATSAPP (default Cần gửi) */
  wa?: string;
  page: number;
};

/* ---------------------------------------------------------------- Tin nhắn

   The message tabs that were one per state (Chờ duyệt, Chờ gửi, Đã gửi,
   Đã đọc, Đã chăm sóc, Đã xin review, Lỗi gửi, Có phản hồi, Cần kiểm tra)
   live under Tin nhắn now, as on Upsell Build 2 pages: a button per kind of
   message, each with its drafts, its queue, its failures and what was sent —
   and Có phản hồi, split by the message the reply answers. */

export const SSU_GROUPS = {
  main: { label: "Tin nhắn chính · cảm ơn", kinds: ["thanks", "custom"] },
  care: { label: "Tin chăm sóc", kinds: ["care_read", "care_upgraded", "edit_reminder"] },
  review: { label: "Tin xin review", kinds: ["review_ask"] },
} as const satisfies Record<string, { label: string; kinds: readonly SsuMessageKind[] }>;
export type SsuGroup = keyof typeof SSU_GROUPS;

export function ssuGroupOf(v: string | undefined): SsuGroup | "replied" {
  return v === "replied" || (v && v in SSU_GROUPS) ? (v as SsuGroup | "replied") : "main";
}

/* The tabs that moved: an old link (a bookmark, Slack) lands in the right place. */
export const OLD_TABS: Record<string, { group: SsuGroup | "replied"; read?: string; check?: string }> = {
  pending: { group: "main" },
  waiting: { group: "main" },
  failed: { group: "main" },
  sent: { group: "main" },
  read: { group: "main", read: "1" },
  cared: { group: "care" },
  review_asked: { group: "review" },
  replied: { group: "replied" },
  needs_check: { group: "replied", check: "0" },
};

/* The kind of the last message sent before the reply — what it answers. */
const REPLY_TO = `(select x.kind from ssu_messages x where x.store_domain = c.store_domain and x.status = 'sent'
                     and x.sent_at <= c.last_reply_at order by x.sent_at desc limit 1)`;
const groupOfKind = (k: string) => `case when ${k} in ('care_read', 'care_upgraded', 'edit_reminder') then 'care' when ${k} = 'review_ask' then 'review' else 'main' end`;


export const PAGE_SIZE = 50;

function customerWhere(tab: SsuTabId, f: SsuFilters): { sql: string; args: unknown[] } {
  const args: unknown[] = [];
  const parts: string[] = [SSU_TABS.find((t) => t.id === tab)?.where ?? "true"];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    parts.push(sql.replace(/\?/g, `$${args.length}`));
  };
  if (f.q) add("(c.store_domain ilike ? or c.email ilike ? or c.store_name ilike ? or c.phone ilike ?)", `%${f.q.trim()}%`);
  if (f.set) add("? = any(c.sets)", f.set);
  if (f.from) add("c.last_selected_at >= ?::date", f.from);
  if (f.to) add("c.last_selected_at < ?::date + 1", f.to);
  if (f.app === "installed") parts.push("coalesce(c.app_status, 'installed') = 'installed'");
  if (f.app === "uninstalled") parts.push("c.app_status = 'uninstalled'");
  if (f.status) add("c.status = ?", f.status);
  return { sql: parts.join(" and "), args };
}

export type CustomerListRow = SsuCustomer & {
  last_message_status: string | null;
  last_message_kind: string | null;
  /** the store set pages they picked (template names), first first */
  pages_used: string[];
};

/* The pages a store picked: distinct template names, in the order first picked. */
const PAGES_USED = `left join lateral (
    select coalesce(array_agg(page order by first), '{}') as pages_used
      from (select coalesce(template_id, store_set || ' · ' || coalesce(page_type, 'page')) as page, min(event_time) as first
              from ssu_selections where store_domain = c.store_domain group by 1) q
  ) pu on true`;

export async function listCustomers(tab: SsuTabId, f: SsuFilters): Promise<{ rows: CustomerListRow[]; total: number; page: number; pages: number }> {
  const p = await db();
  const w = customerWhere(tab, f);
  const order =
    tab === "updated"
      ? "c.upgraded_at desc nulls last"
      : tab === "pages_updated"
        ? "c.pages_updated_at desc nulls last"
        : "c.last_selected_at desc nulls last";
  const total = Number((await p.query(`select count(*) as n from ssu_customers c where ${w.sql}`, w.args)).rows[0].n);
  const page = Math.max(1, Math.floor(f.page) || 1);
  const { rows } = await p.query<CustomerListRow>(
    `select c.*, m.status as last_message_status, m.kind as last_message_kind, pu.pages_used
       from ssu_customers c
       left join lateral (select status, kind from ssu_messages where store_domain = c.store_domain order by created_at desc limit 1) m on true
       ${PAGES_USED}
      where ${w.sql} order by ${order} limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
    w.args,
  );
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

export type MessageListRow = SsuMessage & {
  store_name: string | null;
  email: string | null;
  phone: string | null;
  sets: string[];
  app_review: number | null;
  crisp_conversations: number | null;
  last_selected_at: string | null;
  pf_plan: string | null;
  ticket_link: string | null;
  read_at: string | null;
};

export async function listMessages(
  statuses: string[],
  f: SsuFilters,
  kinds?: readonly string[],
  limit = PAGE_SIZE,
): Promise<{ rows: MessageListRow[]; total: number; page: number; pages: number }> {
  const p = await db();
  const w = customerWhere("all", f);
  const n = w.args.length;
  let sql = `from ssu_messages m join ssu_customers c on c.store_domain = m.store_domain where m.status = any($${n + 1}) and ${w.sql}`;
  const args: unknown[] = [...w.args, statuses];
  if (f.kind) {
    args.push(f.kind);
    sql += ` and m.kind = $${args.length}`;
  }
  if (kinds) {
    args.push(kinds);
    sql += ` and m.kind = any($${args.length})`;
  }
  if (f.read === "1") sql += " and c.read_at is not null";
  if (f.read === "0") sql += " and c.read_at is null";
  const total = Number((await p.query(`select count(*) as n ${sql}`, args)).rows[0].n);
  const page = Math.max(1, Math.floor(f.page) || 1);
  const { rows } = await p.query<MessageListRow>(
    `select m.*, c.store_name, c.email, c.phone, c.sets, c.app_review, c.crisp_conversations, c.last_selected_at, c.pf_plan, c.ticket_link, c.read_at
       ${sql} order by coalesce(m.sent_at, m.created_at) desc limit ${limit} offset ${(page - 1) * limit}`,
    args,
  );
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

/* ---- WhatsApp: the care messages, sent again by hand ------------------------

   Every care message (SSU_GROUPS.care) that went out on Crisp, with the
   store's phone (AC2) and the text written for WhatsApp, to send from
   someone's phone and mark. Cần gửi leaves out a customer who has replied
   since — the conversation is going on Crisp — and one with no number. */

const WA_BASE = "m.status = 'sent' and m.kind = any($1)";
const HAS_PHONE = "coalesce(trim(c.phone), '') <> ''";
export const SSU_WHATSAPP = {
  todo: {
    label: "Cần gửi",
    sql: `m.whatsapp_sent_at is null and m.whatsapp_skipped_at is null and ${HAS_PHONE} and not c.replied`,
  },
  sent: { label: "Đã gửi WhatsApp", sql: "m.whatsapp_sent_at is not null" },
  skipped: { label: "Không dùng WhatsApp", sql: "m.whatsapp_skipped_at is not null" },
  no_phone: { label: "Không có số", sql: `m.whatsapp_sent_at is null and m.whatsapp_skipped_at is null and not (${HAS_PHONE})` },
} as const;
export type SsuWhatsappPart = keyof typeof SSU_WHATSAPP;
export const ssuWhatsappPartOf = (v: string | undefined): SsuWhatsappPart => (v && Object.hasOwn(SSU_WHATSAPP, v) ? (v as SsuWhatsappPart) : "todo");

export async function whatsappCounts(): Promise<Record<SsuWhatsappPart, number>> {
  const p = await db();
  const parts = Object.keys(SSU_WHATSAPP) as SsuWhatsappPart[];
  const { rows } = await p.query(
    `select ${parts.map((k) => `count(*) filter (where ${SSU_WHATSAPP[k].sql})::int as "${k}"`).join(", ")}
       from ssu_messages m join ssu_customers c on c.store_domain = m.store_domain where ${WA_BASE}`,
    [SSU_GROUPS.care.kinds],
  );
  return Object.fromEntries(parts.map((k) => [k, Number(rows[0]?.[k] ?? 0)])) as Record<SsuWhatsappPart, number>;
}

export async function listWhatsapp(part: SsuWhatsappPart, f: SsuFilters): Promise<{ rows: MessageListRow[]; total: number; page: number; pages: number }> {
  const p = await db();
  const args: unknown[] = [SSU_GROUPS.care.kinds];
  let sql = `from ssu_messages m join ssu_customers c on c.store_domain = m.store_domain where ${WA_BASE} and ${SSU_WHATSAPP[part].sql}`;
  if (f.q?.trim()) {
    args.push(`%${f.q.trim()}%`);
    sql += ` and (c.store_domain ilike $${args.length} or c.email ilike $${args.length} or c.store_name ilike $${args.length})`;
  }
  if (f.kind) {
    args.push(f.kind);
    sql += ` and m.kind = $${args.length}`;
  }
  const total = Number((await p.query(`select count(*) as n ${sql}`, args)).rows[0].n);
  const page = Math.max(1, Math.floor(f.page) || 1);
  const { rows } = await p.query<MessageListRow>(
    `select m.*, c.store_name, c.email, c.phone, c.sets, c.app_review, c.crisp_conversations, c.last_selected_at, c.pf_plan, c.ticket_link, c.read_at
       ${sql} order by m.sent_at desc nulls last limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
    args,
  );
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** The feed, newest first, for the "per minute" tab. */
export async function listSelections(f: SsuFilters, limit = 300): Promise<(SsuSelection & { store_name: string | null; status: string | null })[]> {
  const p = await db();
  const args: unknown[] = [];
  const parts = ["true"];
  if (f.q) {
    args.push(`%${f.q.trim()}%`);
    parts.push(`(s.store_domain ilike $${args.length} or s.email ilike $${args.length})`);
  }
  if (f.set) {
    args.push(f.set);
    parts.push(`s.store_set = $${args.length}`);
  }
  if (f.from) {
    args.push(f.from);
    parts.push(`s.event_time >= $${args.length}::date`);
  }
  if (f.to) {
    args.push(f.to);
    parts.push(`s.event_time < $${args.length}::date + 1`);
  }
  const { rows } = await p.query(
    `select s.*, c.store_name, c.status from ssu_selections s left join ssu_customers c on c.store_domain = s.store_domain
      where ${parts.join(" and ")} order by s.event_time desc limit ${limit}`,
    args,
  );
  return rows;
}

/* ---------------------------------------------------------------- stores using page sets */

export type StoreRow = CustomerListRow & { page_count: number; days_on_app: number | null };

export type StoreStats = {
  rows: StoreRow[];
  total: number;
  page: number;
  pages: number;
  summary: {
    stores: number;
    installed: number;
    paid: number;
    page_uses: number;
    avg_pages: number;
    avg_days_on_app: number | null;
    by_set: { store_set: string; stores: number; pages: number }[];
    by_plan: { plan: string; stores: number }[];
    by_country: { country: string; stores: number }[];
  };
};

/** One row per store that picked a Store set page: the pages it uses, and
    the store (install date, days on the app, plans, country, pages). */
export async function storeStats(f: SsuFilters, limit = 100): Promise<StoreStats> {
  const p = await db();
  const w = customerWhere("all", f);
  const total = Number((await p.query(`select count(*) as n from ssu_customers c where ${w.sql}`, w.args)).rows[0].n);
  const page = Math.max(1, Math.floor(f.page) || 1);
  const { rows } = await p.query<StoreRow>(
    `select c.*, null as last_message_status, null as last_message_kind, pu.pages_used,
            cardinality(pu.pages_used) as page_count,
            case when c.installed_at is not null then floor(extract(epoch from (coalesce(c.uninstalled_at, now()) - c.installed_at)) / 86400)::int end as days_on_app
       from ssu_customers c ${PAGES_USED}
      where ${w.sql} order by cardinality(pu.pages_used) desc, c.last_selected_at desc
      limit ${limit} offset ${(page - 1) * limit}`,
    w.args,
  );
  const sum = (
    await p.query(
      `select count(*) as stores,
              count(*) filter (where coalesce(c.app_status, 'installed') = 'installed') as installed,
              count(*) filter (where coalesce(c.pf_price, 0) > 0) as paid,
              avg(extract(epoch from (coalesce(c.uninstalled_at, now()) - c.installed_at)) / 86400) as avg_days
         from ssu_customers c where ${w.sql}`,
      w.args,
    )
  ).rows[0];
  const uses = (
    await p.query(
      `select count(distinct (s.store_domain, coalesce(s.template_id, s.store_set || s.page_type))) as n
         from ssu_selections s join ssu_customers c on c.store_domain = s.store_domain where ${w.sql}`,
      w.args,
    )
  ).rows[0];
  const bySet = await p.query(
    `select s.store_set, count(distinct s.store_domain) as stores, count(distinct (s.store_domain, coalesce(s.template_id, s.page_type))) as pages
       from ssu_selections s join ssu_customers c on c.store_domain = s.store_domain where ${w.sql}
      group by 1 order by 2 desc`,
    w.args,
  );
  const byPlan = await p.query(
    `select coalesce(c.pf_plan, 'Chưa rõ') as plan, count(*) as stores from ssu_customers c where ${w.sql} group by 1 order by 2 desc limit 12`,
    w.args,
  );
  const byCountry = await p.query(
    `select coalesce(c.country, 'Chưa rõ') as country, count(*) as stores from ssu_customers c where ${w.sql} group by 1 order by 2 desc limit 12`,
    w.args,
  );
  const stores = Number(sum.stores);
  return {
    rows,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    summary: {
      stores,
      installed: Number(sum.installed),
      paid: Number(sum.paid),
      page_uses: Number(uses.n),
      avg_pages: stores ? Number(uses.n) / stores : 0,
      avg_days_on_app: sum.avg_days === null ? null : Number(sum.avg_days),
      by_set: bySet.rows.map((r) => ({ store_set: r.store_set, stores: Number(r.stores), pages: Number(r.pages) })),
      by_plan: byPlan.rows.map((r) => ({ plan: r.plan, stores: Number(r.stores) })),
      by_country: byCountry.rows.map((r) => ({ country: r.country, stores: Number(r.stores) })),
    },
  };
}

export async function ssuCounts(): Promise<Record<string, number>> {
  const p = await db();
  const cols = SSU_TABS.filter((t) => t.where).map((t) => `count(*) filter (where ${t.where}) as "${t.id}"`);
  const { rows } = await p.query(`select ${cols.join(", ")} from ssu_customers c`);
  const m = await p.query<{ status: string; n: number }>("select status, count(*) as n from ssu_messages group by status");
  const by = Object.fromEntries(m.rows.map((r) => [r.status, Number(r.n)]));
  const today = await p.query("select count(*) as n from ssu_selections where event_time > now() - interval '24 hours'");
  const check = await p.query("select count(*) filter (where needs_check) as n from ssu_customers");
  const needsCheck = Number(check.rows[0].n);
  const wa = await p.query(
    `select count(*) as n from ssu_messages m join ssu_customers c on c.store_domain = m.store_domain where ${WA_BASE} and ${SSU_WHATSAPP.todo.sql}`,
    [SSU_GROUPS.care.kinds],
  );
  return {
    ...Object.fromEntries(Object.entries(rows[0] ?? {}).map(([k, v]) => [k, Number(v)])),
    pending: by.pending_review ?? 0,
    waiting: (by.approved ?? 0) + (by.sending ?? 0),
    failed: by.failed ?? 0,
    needs_check: needsCheck,
    /* Tin nhắn: what waits on an admin — drafts, and replies nobody checked */
    messages: (by.pending_review ?? 0) + needsCheck,
    feed: Number(today.rows[0].n),
    /* WhatsApp: the care messages still to send by hand */
    whatsapp: Number(wa.rows[0].n),
    stores: Number(rows[0]?.all ?? 0),
  };
}

/** Per group: drafts waiting, queued, failed, sent, and sent to a customer
    who read (the read is per conversation, as Crisp tells it). */
export async function groupCounts(): Promise<Record<SsuGroup, { pending: number; waiting: number; failed: number; sent: number; read: number }>> {
  const p = await db();
  const { rows } = await p.query(
    `select ${groupOfKind("m.kind")} as g,
            count(*) filter (where m.status = 'pending_review') as pending,
            count(*) filter (where m.status in ('approved', 'sending')) as waiting,
            count(*) filter (where m.status = 'failed') as failed,
            count(*) filter (where m.status = 'sent') as sent,
            count(*) filter (where m.status = 'sent' and c.read_at is not null) as read
       from ssu_messages m join ssu_customers c on c.store_domain = m.store_domain group by 1`,
  );
  const out = Object.fromEntries(
    (Object.keys(SSU_GROUPS) as SsuGroup[]).map((g) => [g, { pending: 0, waiting: 0, failed: 0, sent: 0, read: 0 }]),
  ) as Record<SsuGroup, { pending: number; waiting: number; failed: number; sent: number; read: number }>;
  for (const r of rows) out[r.g as SsuGroup] = { pending: Number(r.pending), waiting: Number(r.waiting), failed: Number(r.failed), sent: Number(r.sent), read: Number(r.read) };
  return out;
}

/** Có phản hồi, per group of the message the reply answers: all, and not checked yet. */
export async function replyCounts(): Promise<Record<SsuGroup, { total: number; unchecked: number }>> {
  const p = await db();
  const { rows } = await p.query(
    `select ${groupOfKind("k")} as g, count(*) as total, count(*) filter (where needs_check) as unchecked
       from (select ${REPLY_TO} as k, c.needs_check from ssu_customers c where c.replied) r group by 1`,
  );
  const out = Object.fromEntries((Object.keys(SSU_GROUPS) as SsuGroup[]).map((g) => [g, { total: 0, unchecked: 0 }])) as Record<
    SsuGroup,
    { total: number; unchecked: number }
  >;
  for (const r of rows) out[r.g as SsuGroup] = { total: Number(r.total), unchecked: Number(r.unchecked) };
  return out;
}

/** The customers who replied to a message of the group, unchecked first. */
export async function listReplies(group: SsuGroup, f: SsuFilters): Promise<{ rows: (CustomerListRow & { reply_to_kind: string | null })[]; total: number; page: number; pages: number }> {
  const p = await db();
  const w = customerWhere("all", f);
  const kinds = SSU_GROUPS[group].kinds as readonly string[];
  const args = [...w.args, kinds];
  let where = `c.replied and ${w.sql} and ${group === "main" ? `coalesce(${REPLY_TO}, 'thanks')` : REPLY_TO} = any($${args.length})`;
  if (f.check === "0") where += " and c.needs_check";
  if (f.check === "1") where += " and not c.needs_check";
  const total = Number((await p.query(`select count(*) as n from ssu_customers c where ${where}`, args)).rows[0].n);
  const page = Math.max(1, Math.floor(f.page) || 1);
  const { rows } = await p.query(
    `select c.*, m.status as last_message_status, m.kind as last_message_kind, pu.pages_used, ${REPLY_TO} as reply_to_kind
       from ssu_customers c
       left join lateral (select status, kind from ssu_messages where store_domain = c.store_domain order by created_at desc limit 1) m on true
       ${PAGES_USED}
      where ${where} order by c.needs_check desc, c.last_reply_at desc nulls last limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
    args,
  );
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

export async function setOptions(): Promise<string[]> {
  const p = await db();
  const { rows } = await p.query<{ store_set: string }>("select distinct store_set from ssu_selections order by store_set");
  return rows.map((r) => r.store_set);
}

export async function customerDetail(domain: string): Promise<{
  selections: SsuSelection[];
  messages: SsuMessage[];
  events: SsuEvent[];
}> {
  const p = await db();
  const [s, m, e] = await Promise.all([
    p.query<SsuSelection>("select * from ssu_selections where store_domain = $1 order by event_time desc limit 100", [domain]),
    p.query<SsuMessage>("select * from ssu_messages where store_domain = $1 order by created_at desc", [domain]),
    p.query<SsuEvent>("select * from ssu_events where store_domain = $1 order by created_at desc limit 100", [domain]),
  ]);
  return { selections: s.rows, messages: m.rows, events: e.rows };
}

export async function jobState(): Promise<{ job: SsuJobState | null; cursor: string | null }> {
  const [job, cursor] = await Promise.all([getInternal<SsuJobState>("job"), getInternal<string>("cursor")]);
  return { job, cursor };
}
