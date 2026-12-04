/* ==========================================================================
   Upsell Responsive — the words the screen and the job share. No server-only
   import: the client components read the labels too.
   ========================================================================== */

export const SEGMENTS = {
  recap: { label: "Recap", hint: "Ticket support mới trong file Recap (trừ Đợi TS check / Hết ca chưa giải quyết)" },
  active: { label: "Active", hint: "Store hoạt động hôm nay (AC2)" },
} as const;
export type Segment = keyof typeof SEGMENTS;
export const isSegment = (s: unknown): s is Segment => s === "recap" || s === "active";

export const STATUS_LABEL: Record<string, string> = {
  pending: "Chờ duyệt",
  approved: "Chờ gửi",
  sending: "Đang gửi",
  sent: "Đã gửi",
  failed: "Lỗi gửi",
  skipped: "Bị loại",
  held: "Giữ cho bản B",
};

/** Why a store got no message — the code is what the stats group by. */
export const SKIP_REASONS = {
  resolution: "Resolution Đợi TS check / Hết ca chưa giải quyết",
  no_domain: "Recap không có store domain",
  no_ticket: "Recap không có ticket Crisp",
  no_ac2: "AC2 không tìm thấy store",
  uninstalled: "Đã gỡ app",
  shopify_unpaid: "Shopify không trả phí (dev / partner / trial…)",
  too_many_pages: "Quá số page publish cho phép",
  no_email: "Không có email",
  /* no longer applied: such stores are looked at again */
  contacted: "Đã liên hệ support trên Crisp (luật cũ, đang xét lại)",
  other_segment: "Đã nhắn ở phân khúc khác",
  already_sent: "Đã gửi tin này cho store / email này rồi",
  blocked_segment: "Khách có segment dev / bad-review trên Crisp",
  reviewed: "Khách đã review app 5★ trên Crisp",
  ended: "Chương trình đã kết thúc",
  admin: "Admin bỏ qua",
  stop_email: "Stop email — store nằm trong danh sách dừng gửi",
} as const;
export type SkipCode = keyof typeof SKIP_REASONS;

export const INTENT_LABEL: Record<string, string> = {
  agree: "Đồng ý",
  decline: "Từ chối",
  question: "Hỏi thêm",
  other: "Khác",
};

export const MOOD_LABEL: Record<string, string> = {
  happy: "Hài lòng",
  neutral: "Bình thường",
  unhappy: "Không hài lòng",
};

/** Where a case stands — what a note is filed under. */
export const STAGE_LABEL: Record<string, string> = {
  open: "Chưa xử lý",
  working: "Đang xử lý",
  done: "Đã xử lý xong",
  dismissed: "Đã bỏ qua",
};

export type UrspNote = { id: string; target_id: string; stage: string; text: string; by: string; at: string; kind: "team" | "customer" | "auto" };

/** "1: …" typed by hand: the numbering is the screen's, so the typed one goes. */
/** The plan a store upgraded from: kept at the upgrade, else the plan (or price) first seen. */
export function upgradeFrom(t: Pick<UrspTarget, "upgraded_from" | "first_plan" | "first_price">): string {
  if (t.upgraded_from) return t.upgraded_from;
  if (t.first_plan) return t.first_plan;
  if (t.first_price === null) return "?";
  const p = Number(t.first_price);
  return p > 0 ? `gói $${p}` : "Free";
}

/** "Free → Builder 5-slot Monthly ($24)" */
export function upgradePath(t: Pick<UrspTarget, "upgraded_from" | "first_plan" | "first_price" | "upgraded_to" | "upgraded_price">): string {
  const to = [t.upgraded_to ?? "?", t.upgraded_price ? `($${Number(t.upgraded_price)})` : ""].filter(Boolean).join(" ");
  return `${upgradeFrom(t)} → ${to}`;
}

export const unnumbered = (s: string) => s.replace(/^\s*\d+\s*[:.)\-–]\s*/, "").trim();

export type UrspTarget = {
  id: string;
  segment: Segment;
  store_domain: string;
  recap_key: string | null;
  email: string | null;
  store_name: string | null;
  country: string | null;
  shopify_plan: string | null;
  pf_plan: string | null;
  pf_price: string | null;
  pages_published: number | null;
  session_id: string | null;
  ticket_link: string | null;
  source: Record<string, string | number | null> | null;
  status: string;
  skip_code: string | null;
  skip_reason: string | null;
  message: string | null;
  error: string | null;
  approved_by: string | null;
  wait_until: string | null;
  sent_at: string | null;
  sent_by: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  last_reply_at: string | null;
  last_reply_text: string | null;
  replies: number;
  reply_intent: string | null;
  mood: string | null;
  mood_note: string | null;
  classified_at: string | null;
  mentioned_at: string | null;
  offer_until: string | null;
  variant: string | null;
  followup_status: string | null;
  followup_message: string | null;
  followup_approved_by: string | null;
  followup_sent_at: string | null;
  followup_error: string | null;
  working_at: string | null;
  working_by: string | null;
  /** the case's PIC — one of URSP_PICS */
  pic: string | null;
  /** marked "Đã review 5★" by hand */
  review5_at: string | null;
  review5_by: string | null;
  dismissed_at: string | null;
  dismissed_by: string | null;
  dismiss_reason: string | null;
  review_ask_status: string | null;
  review_asked_at: string | null;
  review_asked_by: string | null;
  review_ask_error: string | null;
  review_ask_where: string | null;
  after_done_read: string | null;
  slack_at: string | null;
  done_at: string | null;
  done_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
  first_price: string | null;
  first_ac2_at: string | null;
  first_review: number | null;
  upgraded_at: string | null;
  upgraded_to: string | null;
  upgraded_price: string | null;
  first_plan: string | null;
  upgraded_from: string | null;
  app_review: number | null;
  reviewed_at: string | null;
  uninstalled_at: string | null;
  crisp_checked_at: string | null;
  slow_checked_at: string | null;
  tracked_at: string | null;
  /** the Shopify store's phone (AC2) and the one the customer gave Crisp */
  phone: string | null;
  crisp_phone: string | null;
  contact_checked_at: string | null;
  /** the Crisp conversations the customer already had — shown, never written in: the offer opens a new one */
  conversations: KnownConversation[] | null;
  whatsapp_sent_at: string | null;
  whatsapp_sent_by: string | null;
  whatsapp_skipped_at: string | null;
  whatsapp_skipped_by: string | null;
  created_at: string;
  updated_at: string;
};

export type KnownConversation = { session_id: string; link: string | null; subject?: string | null; updated_at?: string | null; inapp?: boolean };

/** The numbers to try on WhatsApp, the store's first, each once. */
export function phonesOf(t: Pick<UrspTarget, "phone" | "crisp_phone">): { label: string; phone: string }[] {
  const out: { label: string; phone: string }[] = [];
  const digits = (p: string) => p.replace(/\D/g, "");
  for (const [label, p] of [["Store (AC2)", t.phone], ["Crisp", t.crisp_phone]] as const) {
    const v = p?.trim();
    if (v && !out.some((o) => digits(o.phone) === digits(v))) out.push({ label, phone: v });
  }
  return out;
}

/** Who can be a case's PIC — picked in a popup on "Tiến hành xử lý" and on "Bỏ qua". */
export const URSP_PICS = ["Logan", "Hew", "Bevis", "Alfie", "Max", "Aasim"] as const;
export type UrspPic = (typeof URSP_PICS)[number];
export const isPic = (v: unknown): v is UrspPic => typeof v === "string" && (URSP_PICS as readonly string[]).includes(v);
