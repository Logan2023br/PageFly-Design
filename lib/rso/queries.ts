import "server-only";

import { db } from "./db";
import type { RsoTarget } from "./types";

/* What the Radar Sold Out screen reads. */

export const RSO_TABS = [
  { id: "todo", label: "Cần làm" },
  { id: "sent", label: "Đã gửi" },
  { id: "reminded", label: "Đã nhắc lại" },
  { id: "upgraded", label: "Đã nâng cấp" },
  { id: "skipped", label: "Bị loại" },
  { id: "settings", label: "Cài đặt" },
] as const;
export type RsoTab = (typeof RSO_TABS)[number]["id"];

export type Funnel = {
  found: number;
  skipped: number;
  sent: number;
  read: number;
  replied: number;
  stopped: number;
  checked: number;
  restocked: number;
  review_asked: number;
  reviewed: number;
  visits_saved: number;
  upgraded: number;
  upgraded_organic: number;
  upgraded_normal: number;
  upgraded_mrr: number;
  reminded: number;
  remind_queued: number;
  remind_failed: number;
  stock_out: number;
  stock_in: number;
  stock_unknown: number;
  remind_read: number;
  review_read: number;
  remind_replied: number;
  remind_eligible: number;
  review_clicked: number;
  review_clicks: number;
};

export async function funnel(): Promise<Funnel> {
  const { rows } = await (await db()).query<Funnel>(`
    select count(*)::int as found,
           count(*) filter (where status = 'skipped')::int as skipped,
           count(*) filter (where sent_at is not null)::int as sent,
           count(*) filter (where read_at is not null)::int as read,
           count(*) filter (where replied_at is not null)::int as replied,
           count(*) filter (where stage = 'stopped')::int as stopped,
           count(*) filter (where stage in ('still_out','restocked','restocked_no_ask','review_asked','reviewed','no_review'))::int as checked,
           count(*) filter (where restocked_at is not null)::int as restocked,
           count(*) filter (where review_asked_at is not null)::int as review_asked,
           count(*) filter (where reviewed_at is not null)::int as reviewed,
           coalesce(sum(visits) filter (where restocked_at is not null), 0)::int as visits_saved,
           count(*) filter (where upgraded_at is not null)::int as upgraded,
           count(*) filter (where upgraded_at is not null and read_at is not null and read_at <= upgraded_at)::int as upgraded_organic,
           count(*) filter (where upgraded_at is not null and (read_at is null or read_at > upgraded_at))::int as upgraded_normal,
           coalesce(sum(upgraded_price) filter (where upgraded_at is not null), 0)::float as upgraded_mrr,
           count(*) filter (where reminder_sent_at is not null)::int as reminded,
           count(*) filter (where reminder_status = 'approved')::int as remind_queued,
           count(*) filter (where reminder_status = 'failed')::int as remind_failed,
           count(*) filter (where stock_state = 'out')::int as stock_out,
           count(*) filter (where stock_state = 'in')::int as stock_in,
           count(*) filter (where stock_state = 'unknown')::int as stock_unknown,
           count(*) filter (where reminder_read_at is not null)::int as remind_read,
           count(*) filter (where review_read_at is not null)::int as review_read,
           count(*) filter (where review_clicked_at is not null)::int as review_clicked,
           coalesce(sum(review_clicks), 0)::int as review_clicks,
           count(*) filter (where status = 'sent' and reminder_status is null and stage in ('waiting','replied','still_out','manual')
                              and coalesce(reply_intent, '') <> 'decline' and coalesce(mood, '') <> 'unhappy'
                              and sent_at < now() - interval '1 day')::int as remind_eligible,
           count(*) filter (where reminder_sent_at is not null and last_reply_at >= reminder_sent_at)::int as remind_replied
      from rso_targets`);
  return rows[0];
}

export async function tabCounts(): Promise<Record<RsoTab, number>> {
  const { rows } = await (await db()).query<{ todo: number; sent: number; skipped: number; upgraded: number; reminded: number }>(`
    select count(*) filter (where status in ('pending','failed') or review_status in ('pending','failed') or reminder_status = 'failed' or stage = 'manual'
                              or (stage = 'replied' and reply_intent in ('help','other','discontinued')))::int as todo,
           count(*) filter (where status = 'sent')::int as sent,
           count(*) filter (where status = 'skipped')::int as skipped,
           count(*) filter (where upgraded_at is not null)::int as upgraded,
           count(*) filter (where reminder_status in ('approved','sent','failed'))::int as reminded
      from rso_targets`);
  return { ...rows[0], settings: 0 };
}

/** Each count on the screen as a list: clicking a count shows its stores below. */
export const FUNNEL_FILTERS = {
  found: { label: "Tìm thấy", where: "status <> 'skipped'", order: "created_at desc" },
  sent: { label: "Đã gửi", where: "sent_at is not null", order: "sent_at desc" },
  read: { label: "Đã xem", where: "read_at is not null", order: "read_at desc" },
  replied: { label: "Khách trả lời", where: "replied_at is not null", order: "last_reply_at desc nulls last" },
  reminded: { label: "Đã nhắc lại", where: "reminder_status in ('approved','sent','failed')", order: "reminder_sent_at desc nulls first, visits desc" },
  upgraded: { label: "Đã nâng cấp", where: "upgraded_at is not null", order: "upgraded_at desc" },
  restocked: { label: "Đã nhập hàng", where: "restocked_at is not null", order: "restocked_at desc" },
  review_asked: { label: "Đã xin review", where: "review_asked_at is not null", order: "review_asked_at desc" },
  review_read: { label: "Đã xem tin xin review", where: "review_read_at is not null", order: "review_read_at desc" },
  review_clicked: { label: "Đã click link review", where: "review_clicked_at is not null", order: "review_clicked_at desc" },
  reviewed: { label: "Đã review", where: "reviewed_at is not null", order: "reviewed_at desc" },
} as const;
export type FunnelFilter = keyof typeof FUNNEL_FILTERS;
export const isFunnelFilter = (x: unknown): x is FunnelFilter => typeof x === "string" && Object.hasOwn(FUNNEL_FILTERS, x);

export async function listTargets(tab: RsoTab, q?: string, filter?: FunnelFilter): Promise<RsoTarget[]> {
  const where = filter
    ? FUNNEL_FILTERS[filter].where
    :
    tab === "todo"
      ? `(status in ('pending','failed','approved') or review_status in ('pending','failed','approved') or reminder_status = 'failed' or stage = 'manual'
          or (stage = 'replied' and reply_intent in ('help','other','discontinued')))`
      : tab === "sent"
        ? "status = 'sent'"
        : tab === "upgraded"
          ? "upgraded_at is not null"
          : tab === "reminded"
            ? "reminder_status in ('approved','sent','failed')"
          : "status = 'skipped'";
  const args: unknown[] = [];
  let extra = "";
  if (q) {
    args.push(`%${q.toLowerCase()}%`);
    extra = ` and (lower(store_domain) like $1 or lower(coalesce(store_name,'')) like $1)`;
  }
  const order = filter ? FUNNEL_FILTERS[filter].order : tab === "sent" ? "sent_at desc" : tab === "reminded" ? "reminder_sent_at desc nulls first, visits desc" : tab === "upgraded" ? "upgraded_at desc" : tab === "todo" ? "visits desc" : "created_at desc";
  const { rows } = await (await db()).query<RsoTarget>(`select * from rso_targets where ${where}${extra} order by ${order} limit 300`, args);
  return rows;
}

/** The latest upgrades, for the strip under the counts. */
export async function recentUpgrades(limit = 8): Promise<RsoTarget[]> {
  const { rows } = await (await db()).query<RsoTarget>(`select * from rso_targets where upgraded_at is not null order by upgraded_at desc limit $1`, [limit]);
  return rows;
}
