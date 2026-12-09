import "server-only";

import { db } from "./db";
import type { Segment, UrspNote, UrspTarget } from "./types";

/* ==========================================================================
   What the Upsell Responsive screen reads: each segment's funnel (found →
   left out, and why → sent → read → replied → agreed → handled → upgraded /
   reviewed, and how satisfied), the days, and the rows of each tab.
   ========================================================================== */

export const PAGE_SIZE = 30;

/* A customer who took up the fix: said yes (Khách đồng ý), or whose case we
   took on (Đang xử lý, Đã xử lý, Kết thúc) — even if the case was let go
   later (Đã bỏ qua, Huỷ khi đang xử lý): they accepted, and the team chose
   (2026-12-09) to count them. "Đã nâng cấp" counts upgrades among these
   alone: a store that went paid without accepting the fix is not this
   upsell's doing. */
/* A cancel clears working_at (core.ts "cancel"), so a case taken on and then
   called off is known by its reason or its events instead. */
const ACCEPTED =
  "(t.reply_intent = 'agree' or t.working_at is not null or t.done_at is not null or t.closed_at is not null" +
  " or t.dismiss_reason = 'Huỷ khi đang xử lý'" +
  " or exists (select 1 from ursp_events e where e.target_id = t.id and e.type in ('working', 'cancelled')))";

export const URSP_TABS = [
  { id: "overview", label: "Tổng quan" },
  { id: "queue", label: "Chờ gửi" },
  { id: "sent", label: "Đã gửi" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "agreed", label: "Khách đồng ý" },
  { id: "working", label: "Đang xử lý" },
  { id: "done", label: "Đã xử lý" },
  { id: "closed", label: "Kết thúc" },
  { id: "upgraded", label: "Đã nâng cấp" },
  { id: "review5", label: "Review 5★" },
  { id: "dismissed", label: "Đã bỏ qua" },
  { id: "skipped", label: "Bị loại" },
  { id: "ab", label: "A/B test" },
  { id: "settings", label: "Cài đặt" },
] as const;
export type UrspTab = (typeof URSP_TABS)[number]["id"];

/* "replied" is no tab of its own any more, but still the count and the sheet's list. "other_reply" no
   tab either: a reply that is not a yes goes to Đã bỏ qua on its own (Khách không quan tâm) */
export const TAB_SQL: Record<Exclude<UrspTab, "overview" | "settings"> | "replied" | "other_reply", string> = {
  queue: "(t.status in ('pending', 'approved', 'sending', 'failed') or t.followup_status in ('pending', 'approved', 'sending', 'failed'))",
  sent: "t.status = 'sent'",
  /* every store messaged, to message again on WhatsApp by hand — narrowed by WHATSAPP (default: Cần gửi) */
  whatsapp: "t.status = 'sent'",
  /* the inbox: replies no one has taken up or let go yet */
  replied: "t.status = 'sent' and t.replied_at is not null and t.working_at is null and t.done_at is null and t.dismissed_at is null",
  /* the replies, split by what Haiku read: a yes (or a happy go-ahead) — the rest is something else */
  agreed: "t.status = 'sent' and t.replied_at is not null and t.working_at is null and t.done_at is null and t.dismissed_at is null and t.reply_intent = 'agree'",
  other_reply:
    "t.status = 'sent' and t.replied_at is not null and t.working_at is null and t.done_at is null and t.dismissed_at is null and coalesce(t.reply_intent, '') <> 'agree'",
  working: "t.status = 'sent' and t.working_at is not null and t.done_at is null and t.dismissed_at is null",
  done: "t.status = 'sent' and t.done_at is not null and t.closed_at is null",
  closed: "t.status = 'sent' and t.closed_at is not null",
  /* the stores that went paid among those that accepted the fix (ACCEPTED) */
  upgraded: `t.status = 'sent' and t.upgraded_at is not null and ${ACCEPTED}`,
  /* marked by hand: the store gave a 5★ review (the row stays in Đã xử lý / Kết thúc too) */
  review5: "t.status = 'sent' and t.review5_at is not null",
  dismissed: "t.status = 'sent' and t.dismissed_at is not null",
  skipped: "t.status = 'skipped'",
  /* the A/B tab lists the stores held for B */
  ab: "t.status = 'held'",
};

export type UrspFilters = {
  q?: string;
  seg?: string;
  from?: string;
  to?: string;
  reason?: string;
  intent?: string;
  mood?: string;
  open?: string;
  /** whether they saw it, and where the reminder stands — a key of SEEN */
  seen?: string;
  /** the A/B test's half: A or B */
  variant?: string;
  /** what came of it — a key of OUTCOME */
  outcome?: string;
  /** WhatsApp, sent by hand — a key of WHATSAPP */
  wa?: string;
  /** the queue's parts: pending (Chờ duyệt), waiting (Chờ gửi), failed */
  status?: "pending" | "waiting" | "failed";
  page?: number;
};

/** "Trạng thái xem" — fixed SQL per key; an unknown key filters nothing. */
export const SEEN = {
  seen: { label: "Đã xem", sql: "t.read_at is not null" },
  unseen: { label: "Chưa xem", sql: "t.read_at is null" },
  delivered: { label: "Đã tới, chưa xem", sql: "t.read_at is null and t.delivered_at is not null" },
  seen_no_reply: { label: "Đã xem, chưa reply", sql: "t.read_at is not null and t.replied_at is null" },
  followup_waiting: { label: "Chờ nhắc lại", sql: "t.read_at is not null and t.replied_at is null and t.done_at is null and t.working_at is null and t.dismissed_at is null and t.followup_status is null" },
  followup_sent: { label: "Đã nhắc lại", sql: "t.followup_sent_at is not null" },
  followup_no_reply: { label: "Đã nhắc lại, vẫn chưa reply", sql: "t.followup_sent_at is not null and t.replied_at is null" },
  offer_live: { label: "Ưu đãi còn hạn", sql: "t.offer_until > now()" },
  offer_expired: { label: "Ưu đãi đã hết hạn", sql: "t.offer_until <= now()" },
} as const;

/** "Kết quả" — fixed SQL per key; an unknown key filters nothing. */
export const OUTCOME = {
  upgraded: { label: "Đã nâng cấp", sql: `t.upgraded_at is not null and ${ACCEPTED}` },
  upgraded_after_done: { label: "Nâng cấp (case đã xử lý)", sql: "t.upgraded_at is not null and (t.done_at is not null or t.closed_at is not null)" },
  reviewed: { label: "Đã review app 5★", sql: "t.reviewed_at is not null" },
  reviewed_after_done: { label: "Review sau khi xử lý", sql: "t.reviewed_at is not null and t.done_at is not null and t.reviewed_at >= t.done_at" },
  reviewed_before: { label: "Đã 5★ từ trước khi gửi", sql: "t.first_review >= 5" },
  not_upgraded: { label: "Chưa nâng cấp", sql: "t.upgraded_at is null" },
  not_reviewed: { label: "Chưa review", sql: "t.reviewed_at is null and coalesce(t.first_review, 0) < 5" },
  done: { label: "Đã xử lý xong", sql: "t.done_at is not null" },
  not_done: { label: "Chưa xử lý", sql: "t.done_at is null and t.dismissed_at is null and t.working_at is null" },
  working: { label: "Đang xử lý", sql: "t.working_at is not null and t.done_at is null and t.dismissed_at is null" },
  dismissed: { label: "Đã bỏ qua", sql: "t.dismissed_at is not null" },
  review_asked: { label: "Đã xin review", sql: "t.review_ask_status = 'sent'" },
  confirmed_after_done: { label: "Khách xác nhận ổn sau xử lý", sql: "t.after_done_read = 'confirmed'" },
  more_after_done: { label: "Khách cần thêm / chưa hài lòng sau xử lý", sql: "t.after_done_read in ('more', 'unhappy')" },
  uninstalled: { label: "Đã gỡ app", sql: "t.uninstalled_at is not null" },
} as const;

/** The WhatsApp tab's parts — fixed SQL per key; an unknown key filters nothing. */
const HAS_PHONE = "(coalesce(t.phone, '') <> '' or coalesce(t.crisp_phone, '') <> '')";
export const WHATSAPP = {
  todo: {
    label: "Cần gửi",
    sql: `t.whatsapp_sent_at is null and t.whatsapp_skipped_at is null and ${HAS_PHONE} and t.replied_at is null and t.working_at is null and t.done_at is null and t.dismissed_at is null`,
  },
  sent: { label: "Đã gửi WhatsApp", sql: "t.whatsapp_sent_at is not null" },
  skipped: { label: "Không dùng WhatsApp", sql: "t.whatsapp_skipped_at is not null" },
  nophone: { label: "Chưa có số", sql: `not ${HAS_PHONE}` },
  all: { label: "Tất cả đã gửi Crisp", sql: "true" },
} as const;
export type WhatsappPart = keyof typeof WHATSAPP;
export const isWhatsappPart = (v: unknown): v is WhatsappPart => typeof v === "string" && Object.hasOwn(WHATSAPP, v);

/* a row is in the queue for its first message, or (sent) for its reminder */
const QUEUE_PART = {
  pending: "(t.status = 'pending' or t.followup_status = 'pending')",
  waiting: "(t.status in ('approved', 'sending') or t.followup_status in ('approved', 'sending'))",
  failed: "(t.status = 'failed' or t.followup_status = 'failed')",
} as const;

const VN = "Asia/Ho_Chi_Minh";

function where(tab: keyof typeof TAB_SQL | null, f: UrspFilters): { sql: string; params: unknown[] } {
  const parts: string[] = tab ? [TAB_SQL[tab]] : [];
  const params: unknown[] = [];
  const add = (clause: (n: number) => string, v: unknown) => {
    params.push(v);
    parts.push(clause(params.length));
  };
  if (f.q?.trim()) add((n) => `(t.store_domain ilike $${n} or t.store_name ilike $${n} or t.email ilike $${n} or t.phone ilike $${n} or t.crisp_phone ilike $${n})`, `%${f.q.trim()}%`);
  if (f.seg === "recap" || f.seg === "active") add((n) => `t.segment = $${n}`, f.seg);
  const day = tab === "sent" || tab === "whatsapp" || tab === "replied" || tab === "agreed" || tab === "other_reply" || tab === "working" || tab === "done" || tab === "dismissed" ? "coalesce(t.sent_at, t.created_at)" : "t.created_at";
  if (f.from) add((n) => `(${day} at time zone '${VN}')::date >= $${n}::date`, f.from);
  if (f.to) add((n) => `(${day} at time zone '${VN}')::date <= $${n}::date`, f.to);
  if (f.reason?.trim()) add((n) => `t.skip_code = $${n}`, f.reason.trim());
  if (f.intent?.trim()) add((n) => `t.reply_intent = $${n}`, f.intent.trim());
  if (f.mood?.trim()) add((n) => `t.mood = $${n}`, f.mood.trim());
  if (f.open === "1") parts.push("t.done_at is null and t.dismissed_at is null and t.working_at is null");
  if (f.outcome && Object.hasOwn(OUTCOME, f.outcome)) parts.push(`(${OUTCOME[f.outcome as keyof typeof OUTCOME].sql})`);
  if (f.variant === "A" || f.variant === "B") add((n) => `t.variant = $${n}`, f.variant);
  if (f.seen && Object.hasOwn(SEEN, f.seen)) parts.push(`(${SEEN[f.seen as keyof typeof SEEN].sql})`);
  if (f.status && Object.hasOwn(QUEUE_PART, f.status)) parts.push(QUEUE_PART[f.status]);
  if (tab === "whatsapp" && isWhatsappPart(f.wa)) parts.push(`(${WHATSAPP[f.wa].sql})`);
  return { sql: parts.length ? `where ${parts.join(" and ")}` : "", params };
}

export type SegmentStats = {
  /** Recap: new rows read since Bắt đầu, and how many were taken (all, or the responsive ones) */
  rows: number;
  responsive: number;
  /** stores looked at (one per store) */
  found: number;
  skipped: number;
  /** kept back for the B half of an A/B test: nothing sent yet */
  held: number;
  queued: number;
  failed: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  agree: number;
  decline: number;
  question: number;
  followup_queued: number;
  followup_sent: number;
  replied_after_followup: number;
  done: number;
  done_open: number;
  working: number;
  dismissed: number;
  upgraded: number;
  upgraded_after_done: number;
  mrr: number;
  reviewed: number;
  reviewed_after_done: number;
  happy: number;
  neutral: number;
  unhappy: number;
  uninstalled: number;
  reasons: { code: string; n: number }[];
};

const STATS_SQL = `count(*)::int as found,
  count(*) filter (where t.status = 'skipped')::int as skipped,
  count(*) filter (where t.status = 'held')::int as held,
  count(*) filter (where t.status in ('pending', 'approved', 'sending'))::int as queued,
  count(*) filter (where t.status = 'failed')::int as failed,
  count(*) filter (where t.status = 'sent')::int as sent,
  count(*) filter (where t.status = 'sent' and t.delivered_at is not null)::int as delivered,
  count(*) filter (where t.status = 'sent' and t.read_at is not null)::int as read,
  count(*) filter (where t.status = 'sent' and t.replied_at is not null)::int as replied,
  count(*) filter (where t.reply_intent = 'agree')::int as agree,
  count(*) filter (where t.reply_intent = 'decline')::int as decline,
  count(*) filter (where t.reply_intent = 'question')::int as question,
  count(*) filter (where t.followup_status in ('pending', 'approved', 'sending'))::int as followup_queued,
  count(*) filter (where t.followup_sent_at is not null)::int as followup_sent,
  count(*) filter (where t.followup_sent_at is not null and t.replied_at >= t.followup_sent_at)::int as replied_after_followup,
  count(*) filter (where t.done_at is not null)::int as done,
  count(*) filter (where t.status = 'sent' and t.replied_at is not null and t.done_at is null and t.dismissed_at is null and t.working_at is null)::int as done_open,
  count(*) filter (where t.status = 'sent' and t.working_at is not null and t.done_at is null and t.dismissed_at is null)::int as working,
  count(*) filter (where t.dismissed_at is not null)::int as dismissed,
  count(*) filter (where t.upgraded_at is not null and ${ACCEPTED})::int as upgraded,
  count(*) filter (where t.upgraded_at is not null and (t.done_at is not null or t.closed_at is not null))::int as upgraded_after_done,
  coalesce(sum(t.upgraded_price) filter (where t.upgraded_at is not null and ${ACCEPTED}), 0)::float as mrr,
  count(*) filter (where t.reviewed_at is not null)::int as reviewed,
  count(*) filter (where t.reviewed_at is not null and t.done_at is not null and t.reviewed_at >= t.done_at)::int as reviewed_after_done,
  count(*) filter (where t.mood = 'happy')::int as happy,
  count(*) filter (where t.mood = 'neutral')::int as neutral,
  count(*) filter (where t.mood = 'unhappy')::int as unhappy,
  count(*) filter (where t.status = 'sent' and t.uninstalled_at is not null)::int as uninstalled`;

/** Each segment's funnel, over the stores the date / search filters keep. */
export async function segmentStats(f: UrspFilters): Promise<Record<Segment, SegmentStats>> {
  const p = await db();
  const w = where(null, { q: f.q, from: f.from, to: f.to });
  const [main, reasons, recap] = await Promise.all([
    p.query<SegmentStats & { segment: Segment }>(`select t.segment, ${STATS_SQL} from ursp_targets t ${w.sql} group by 1`, w.params),
    p.query<{ segment: Segment; code: string; n: number }>(
      `select t.segment, coalesce(t.skip_code, 'other') as code, count(*)::int as n from ursp_targets t
        ${w.sql ? `${w.sql} and` : "where"} t.status = 'skipped' group by 1, 2 order by 3 desc`,
      w.params,
    ),
    p.query<{ rows: number; responsive: number }>(
      `select count(*)::int as rows, count(*) filter (where responsive)::int as responsive from ursp_recap_rows r
        where ($1::date is null or (r.seen_at at time zone '${VN}')::date >= $1::date)
          and ($2::date is null or (r.seen_at at time zone '${VN}')::date <= $2::date)`,
      [f.from ?? null, f.to ?? null],
    ),
  ]);
  const empty = (): SegmentStats => ({
    rows: 0,
    responsive: 0,
    found: 0,
    skipped: 0,
    held: 0,
    queued: 0,
    failed: 0,
    sent: 0,
    delivered: 0,
    read: 0,
    replied: 0,
    agree: 0,
    decline: 0,
    question: 0,
    followup_queued: 0,
    followup_sent: 0,
    replied_after_followup: 0,
    done: 0,
    done_open: 0,
    working: 0,
    dismissed: 0,
    upgraded: 0,
    upgraded_after_done: 0,
    mrr: 0,
    reviewed: 0,
    reviewed_after_done: 0,
    happy: 0,
    neutral: 0,
    unhappy: 0,
    uninstalled: 0,
    reasons: [],
  });
  const out: Record<Segment, SegmentStats> = { recap: empty(), active: empty() };
  for (const { segment, ...r } of main.rows) Object.assign(out[segment], r);
  for (const r of reasons.rows) out[r.segment].reasons.push({ code: r.code, n: r.n });
  Object.assign(out.recap, recap.rows[0]);
  return out;
}

export type DayRow = { day: string; segment: Segment; found: number; skipped: number; sent: number; replied: number; agree: number; done: number };

/** The last 14 days: stores found that day, and of those how many were sent, replied, handled. */
export async function byDay(): Promise<DayRow[]> {
  const { rows } = await (await db()).query<DayRow>(
    `select to_char((t.created_at at time zone '${VN}')::date, 'YYYY-MM-DD') as day, t.segment,
            count(*)::int as found,
            count(*) filter (where t.status = 'skipped')::int as skipped,
            count(*) filter (where t.status = 'sent')::int as sent,
            count(*) filter (where t.replied_at is not null)::int as replied,
            count(*) filter (where t.reply_intent = 'agree')::int as agree,
            count(*) filter (where t.done_at is not null)::int as done
       from ursp_targets t where t.created_at > now() - interval '14 days'
      group by 1, 2 order by 1 desc, 2`,
  );
  return rows;
}

export async function tabCounts(): Promise<Record<string, number>> {
  const p = await db();
  const sel = Object.entries(TAB_SQL)
    .map(([k, sql]) => `count(*) filter (where ${sql})::int as ${k}`)
    .join(", ");
  const { rows } = await p.query<Record<string, number>>(
    `select ${sel}, count(*) filter (where t.status = 'pending' or t.followup_status = 'pending')::int as pending,
            count(*) filter (where t.status = 'failed' or t.followup_status = 'failed')::int as failed_any,
            count(*) filter (where ${TAB_SQL.sent} and t.variant = 'A')::int as sent_a,
            count(*) filter (where ${TAB_SQL.sent} and t.variant = 'B')::int as sent_b,
            count(*) filter (where ${TAB_SQL.replied} and t.variant = 'A')::int as replied_a,
            count(*) filter (where ${TAB_SQL.replied} and t.variant = 'B')::int as replied_b,
            count(*) filter (where ${TAB_SQL.agreed} and t.variant = 'A')::int as agreed_a,
            count(*) filter (where ${TAB_SQL.agreed} and t.variant = 'B')::int as agreed_b,
            count(*) filter (where t.status = 'sent' and t.replied_at is not null and t.done_at is null and t.dismissed_at is null and t.working_at is null)::int as replied_open,
            ${(Object.keys(WHATSAPP) as WhatsappPart[]).map((k) => `count(*) filter (where ${TAB_SQL.whatsapp} and ${WHATSAPP[k].sql})::int as wa_${k}`).join(", ")}
       from ursp_targets t`,
  );
  return rows[0] ?? {};
}

export async function listTargets(
  tab: keyof typeof TAB_SQL,
  f: UrspFilters,
): Promise<{ rows: UrspTarget[]; total: number; page: number; pages: number }> {
  const p = await db();
  const w = where(tab, f);
  const total = (await p.query<{ n: number }>(`select count(*)::int as n from ursp_targets t ${w.sql}`, w.params)).rows[0].n;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(f.page ?? 1) || 1), pages);
  const order =
    tab === "replied" || tab === "agreed" || tab === "other_reply"
      ? "t.last_reply_at desc nulls last"
      : tab === "working"
        ? "t.working_at desc"
        : tab === "done"
          ? "t.done_at desc"
          : tab === "closed"
            ? "t.closed_at desc"
          : tab === "upgraded"
            ? "t.upgraded_at desc"
          : tab === "review5"
            ? "t.review5_at desc"
          : tab === "dismissed"
            ? "t.dismissed_at desc"
          : tab === "queue"
        ? "case t.status when 'failed' then 0 when 'pending' then 1 else 2 end, t.created_at"
        : tab === "skipped"
          ? "t.created_at desc"
          : "t.sent_at desc nulls last";
  const { rows } = await p.query<UrspTarget>(`select * from ursp_targets t ${w.sql} order by ${order} limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`, w.params);
  return { rows, total, page, pages };
}

/** The latest Recap rows read, responsive or not — to see what the job saw. */
export async function recentRecapRows(limit = 15): Promise<
  { row_key: string; sheet_row: number | null; recap_at: string | null; store_domain: string | null; category_issue: string | null; resolution: string | null; responsive: boolean | null; target_id: string | null }[]
> {
  const { rows } = await (await db()).query(
    "select row_key, sheet_row, recap_at, store_domain, category_issue, resolution, responsive, target_id from ursp_recap_rows order by seen_at desc, sheet_row desc nulls last limit $1",
    [limit],
  );
  return rows;
}

export async function targetEvents(id: string): Promise<{ type: string; actor: string; detail: Record<string, unknown> | null; at: string }[]> {
  const { rows } = await (await db()).query("select type, actor, detail, at from ursp_events where target_id = $1 order by at desc limit 30", [id]);
  return rows;
}

/* ---------------------------------------------------------------- A/B test */

export type AbArm = {
  variant: "A" | "B";
  sent: number;
  held: number;
  queued: number;
  read: number;
  replied: number;
  agree: number;
  decline: number;
  followup_sent: number;
  replied_after_followup: number;
  done: number;
  upgraded: number;
  reviewed: number;
  happy: number;
  neutral: number;
  unhappy: number;
  /** hours from the message to the first reply, on average */
  reply_hours: number | null;
};

/** Each half of the test: the stores given A or B, and what they did. */
export async function abStats(): Promise<Record<"A" | "B", AbArm>> {
  const { rows } = await (await db()).query<AbArm>(
    `select t.variant,
            count(*) filter (where t.status = 'sent')::int as sent,
            count(*) filter (where t.status = 'held')::int as held,
            count(*) filter (where t.status in ('pending', 'approved', 'sending'))::int as queued,
            count(*) filter (where t.status = 'sent' and t.read_at is not null)::int as read,
            count(*) filter (where t.status = 'sent' and t.replied_at is not null)::int as replied,
            count(*) filter (where t.reply_intent = 'agree')::int as agree,
            count(*) filter (where t.reply_intent = 'decline')::int as decline,
            count(*) filter (where t.followup_sent_at is not null)::int as followup_sent,
            count(*) filter (where t.followup_sent_at is not null and t.replied_at >= t.followup_sent_at)::int as replied_after_followup,
            count(*) filter (where t.done_at is not null)::int as done,
            count(*) filter (where t.upgraded_at is not null)::int as upgraded,
            count(*) filter (where t.reviewed_at is not null)::int as reviewed,
            count(*) filter (where t.mood = 'happy')::int as happy,
            count(*) filter (where t.mood = 'neutral')::int as neutral,
            count(*) filter (where t.mood = 'unhappy')::int as unhappy,
            round((avg(extract(epoch from (t.replied_at - t.sent_at)) / 3600) filter (where t.replied_at is not null))::numeric, 1)::float as reply_hours
       from ursp_targets t where t.variant in ('A', 'B') group by 1`,
  );
  const empty = (variant: "A" | "B"): AbArm => ({
    variant,
    sent: 0,
    held: 0,
    queued: 0,
    read: 0,
    replied: 0,
    agree: 0,
    decline: 0,
    followup_sent: 0,
    replied_after_followup: 0,
    done: 0,
    upgraded: 0,
    reviewed: 0,
    happy: 0,
    neutral: 0,
    unhappy: 0,
    reply_hours: null,
  });
  const out = { A: empty("A"), B: empty("B") };
  for (const r of rows) out[r.variant] = { ...empty(r.variant), ...r };
  return out;
}

export type AbVerdict = {
  /** B's rate minus A's, in points */
  diff: number | null;
  /** two-sided p of a two-proportion z-test; null without enough to test */
  p: number | null;
  /** stores per arm for an 80%-power test at this difference — "how many more to know" */
  needed: number | null;
};

/** Standard normal CDF (Abramowitz–Stegun 7.1.26). */
function phi(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Is B's rate different from A's, or is it noise? `x` successes out of `n` sent, per arm. */
export function abVerdict(xa: number, na: number, xb: number, nb: number): AbVerdict {
  if (!na || !nb) return { diff: null, p: null, needed: null };
  const pa = xa / na;
  const pb = xb / nb;
  const diff = Math.round((pb - pa) * 1000) / 10;
  const pool = (xa + xb) / (na + nb);
  const se = Math.sqrt(pool * (1 - pool) * (1 / na + 1 / nb));
  const p = se > 0 ? 2 * (1 - phi(Math.abs(pb - pa) / se)) : null;
  const d = Math.abs(pb - pa);
  const needed = d > 0 ? Math.ceil(((1.96 + 0.84) ** 2 * (pa * (1 - pa) + pb * (1 - pb))) / d ** 2) : null;
  return { diff, p: p === null ? null : Math.round(p * 1000) / 1000, needed };
}

export type AbSegmentRow = { variant: "A" | "B"; segment: Segment; sent: number; held: number; queued: number; read: number; replied: number; agree: number };

/** The same halves split by segment: both should have Recap and Active, in like numbers. */
export async function abBySegment(): Promise<AbSegmentRow[]> {
  const { rows } = await (await db()).query<AbSegmentRow>(
    `select t.variant, t.segment,
            count(*) filter (where t.status = 'sent')::int as sent,
            count(*) filter (where t.status = 'held')::int as held,
            count(*) filter (where t.status in ('pending', 'approved', 'sending'))::int as queued,
            count(*) filter (where t.status = 'sent' and t.read_at is not null)::int as read,
            count(*) filter (where t.status = 'sent' and t.replied_at is not null)::int as replied,
            count(*) filter (where t.reply_intent = 'agree')::int as agree
       from ursp_targets t where t.variant in ('A', 'B') group by 1, 2 order by 2, 1`,
  );
  return rows;
}

/** The notes of the rows on screen, oldest first, by row. */
export async function notesFor(ids: string[]): Promise<Record<string, UrspNote[]>> {
  if (!ids.length) return {};
  const { rows } = await (await db()).query<UrspNote>(
    "select id, target_id, stage, text, by, at, kind from ursp_notes where target_id = any($1::bigint[]) order by at, id",
    [ids],
  );
  const out: Record<string, UrspNote[]> = {};
  for (const n of rows) (out[String(n.target_id)] ??= []).push({ ...n, at: new Date(n.at).toISOString() });
  return out;
}

export type AbPick = {
  /** the message to keep */
  winner: "A" | "B";
  /** a difference the numbers can stand behind (p < 0.05), not a lean */
  sure: boolean;
  /** one line: why */
  why: string;
  /** each measure compared, the deciding ones first */
  lines: { label: string; a: string; b: string; diff: number | null; p: number | null; lead: "A" | "B" | null }[];
};

/**
 * Which message to keep when the test stops. What a store does further
 * down counts more — an upgrade over an agreement over a reply over a read.
 * The first of those where one side is ahead beyond chance (p < 0.05)
 * decides; with none, the side ahead on more of them, weighed the same way;
 * a tie keeps A, the message every store has had.
 */
export function abPick(A: AbArm, B: AbArm): AbPick {
  const measures: { label: string; key: keyof AbArm; weight: number }[] = [
    { label: "Nâng cấp", key: "upgraded", weight: 4 },
    { label: "Đồng ý", key: "agree", weight: 3 },
    { label: "Phản hồi", key: "replied", weight: 2 },
    { label: "Đã xem", key: "read", weight: 1 },
  ];
  const pct = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : "—");
  const lines = measures.map((m) => {
    const a = A[m.key] as number;
    const b = B[m.key] as number;
    const v = abVerdict(a, A.sent, b, B.sent);
    return {
      label: m.label,
      weight: m.weight,
      a: `${a} · ${pct(a, A.sent)}`,
      b: `${b} · ${pct(b, B.sent)}`,
      diff: v.diff,
      p: v.p,
      lead: v.diff === null || v.diff === 0 ? null : v.diff > 0 ? ("B" as const) : ("A" as const),
    };
  });
  const out = (winner: "A" | "B", sure: boolean, why: string): AbPick => ({ winner, sure, why, lines: lines.map((l) => ({ label: l.label, a: l.a, b: l.b, diff: l.diff, p: l.p, lead: l.lead })) });
  if (!A.sent || !B.sent) return out(A.sent || !B.sent ? "A" : "B", false, "Một bản chưa gửi cho store nào — chưa so được, giữ bản đã gửi.");
  const decided = lines.find((l) => l.p !== null && l.p < 0.05 && l.lead);
  if (decided) return out(decided.lead!, true, `Bản ${decided.lead} hơn rõ về ${decided.label.toLowerCase()} (${decided.diff! > 0 ? "+" : ""}${decided.diff} điểm %, p = ${decided.p}).`);
  const score = lines.reduce((s, l) => s + (l.lead === "B" ? l.weight : l.lead === "A" ? -l.weight : 0), 0);
  const winner = score > 0 ? "B" : "A";
  const ahead = lines.filter((l) => l.lead === winner).map((l) => l.label.toLowerCase());
  return out(
    winner,
    false,
    score === 0
      ? "Hai bản ngang nhau — giữ bản A (mẫu mọi store đã nhận). Chưa chỉ số nào chênh đủ chắc chắn."
      : `Bản ${winner} nhỉnh hơn về ${ahead.join(", ")} — nhưng chưa chỉ số nào chênh đủ chắc chắn (p < 0.05), có thể chỉ là ngẫu nhiên.`,
  );
}

/** Cases on Khách đồng ý, and how many are not on Slack yet — the settings tab shows both and offers to send them. */
export async function countAgreedUnsent(): Promise<{ agreed: number; unsent: number; stores: { name: string; domain: string; slack_at: string | null }[] }> {
  const { rows } = await (await db()).query<{ store_name: string | null; store_domain: string; slack_at: string | null }>(
    `select store_name, store_domain, slack_at from ursp_targets t where ${TAB_SQL.agreed} order by t.last_reply_at desc`,
  );
  return {
    agreed: rows.length,
    unsent: rows.filter((r) => !r.slack_at).length,
    stores: rows.map((r) => ({ name: r.store_name || r.store_domain, domain: r.store_domain, slack_at: r.slack_at ? new Date(r.slack_at).toISOString() : null })),
  };
}
