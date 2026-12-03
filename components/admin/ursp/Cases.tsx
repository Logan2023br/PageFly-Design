import Link from "next/link";
import { CrispLink, Pill, PhoneLine } from "@/components/admin/upsell/bits";
import { EmptyState, ExistingConversations } from "@/components/admin/section/Section";
import { CaseNotes, DoneButton, QueueActions, SendAnyway, TrackButton } from "./Controls";
import { HREF, SEG_TONE, short } from "./shared";
import { deadlineText } from "@/lib/ursp/core";
import { INTENT_LABEL, MOOD_LABEL, SEGMENTS, SKIP_REASONS, STAGE_LABEL, STATUS_LABEL, phonesOf, unnumbered, upgradePath, type UrspNote, type UrspTarget } from "@/lib/ursp/types";

/* ==========================================================================
   Upsell Responsive — the lists: one row per store messaged (Đã gửi and
   the tabs after it), the messages waiting (Chờ gửi), the stores left out
   (Bị loại). Server components; the buttons are Controls.
   ========================================================================== */

export function StoreCell({ t }: { t: UrspTarget }) {
  return (
    <div className="grid gap-0.5">
      <span className="font-semibold text-pf-text">{t.store_name || t.store_domain}</span>
      <span className="text-[11.5px] text-pf-faint">{t.store_domain}</span>
      {t.email && <span className="text-[11.5px] text-pf-faint">{t.email}</span>}
      {phonesOf(t).map((p) => (
        <span key={p.phone} className="flex flex-wrap items-center gap-1">
          <PhoneLine phone={p.phone} />
          {p.label === "Crisp" && <span className="text-[10.5px] text-pf-faint">(Crisp)</span>}
        </span>
      ))}
      <span className="text-[11.5px] text-pf-muted">
        {[t.shopify_plan && `Shopify ${t.shopify_plan}`, t.pf_plan && `PF ${t.pf_plan}`, t.pages_published !== null && `${t.pages_published} page publish`, t.country]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </div>
  );
}

export function SourceCell({ t }: { t: UrspTarget }) {
  const s = t.source ?? {};
  return (
    <div className="grid justify-items-start gap-1">
      <span className="flex flex-wrap gap-1">
        <Pill tone={SEG_TONE[t.segment]}>{SEGMENTS[t.segment].label}</Pill>
        {t.variant && <Pill tone={t.variant === "B" ? "ok" : "primary"}>Bản {t.variant}</Pill>}
      </span>
      {t.segment === "recap" ? (
        <div className="text-[11.5px] text-pf-muted">
          <div>
            {s.category_issue ?? "—"} · {s.resolution ?? "—"}
          </div>
          {s.issue_summary && <div className="line-clamp-2 text-pf-body">{String(s.issue_summary)}</div>}
          <div className="text-pf-faint">
            {s.recap_at ? `Recap ${short(String(s.recap_at))}` : ""}
            {s.pic ? ` · ${s.pic}` : ""}
            {s.sheet_row ? ` · dòng ${s.sheet_row}` : ""}
          </div>
        </div>
      ) : (
        <div className="text-[11.5px] text-pf-muted">{s.active_at ? `Hoạt động ${short(String(s.active_at))}` : ""}</div>
      )}
    </div>
  );
}

function Msg({ text, label = "Xem tin đã gửi" }: { text: string | null; label?: string }) {
  if (!text) return <span className="text-pf-faint">—</span>;
  return (
    <details className="text-[11.5px]">
      <summary className="cursor-pointer text-pf-muted hover:text-pf-text">{label}</summary>
      <pre className="mt-1 max-w-[340px] whitespace-pre-wrap rounded-pf-md border border-pf-border bg-pf-bg-deep p-2 font-sans text-pf-body">{text}</pre>
    </details>
  );
}

/** The time has come — outside the component: reading the clock is not a render's job. */
const isPast = (at: string) => new Date(at).getTime() <= Date.now();

/** Whether the customer has seen the offer — and where the reminder stands. */
function Seen({ t, hours }: { t: UrspTarget; hours: number }) {
  const due = t.read_at ? new Date(new Date(t.read_at).getTime() + hours * 3_600_000).toISOString() : null;
  const expired = !!t.offer_until && isPast(t.offer_until);
  const reminder =
    t.followup_status === "sent" && t.followup_sent_at ? (
      <span className="whitespace-nowrap text-pf-warn">Đã nhắc lại {short(t.followup_sent_at)}</span>
    ) : t.followup_status === "pending" ? (
      <span className="text-pf-primary-hi">Tin nhắc lại chờ duyệt</span>
    ) : t.followup_status === "approved" || t.followup_status === "sending" ? (
      <span className="text-pf-muted">Tin nhắc lại chờ gửi</span>
    ) : t.followup_status === "failed" ? (
      <span className="text-pf-danger">Nhắc lại lỗi gửi</span>
    ) : t.followup_status === "skipped" ? (
      <span className="text-pf-faint">Không nhắc lại</span>
    ) : t.read_at && !t.replied_at && !t.done_at && due ? (
      expired || (t.offer_until && due >= new Date(t.offer_until).toISOString()) ? (
        <span className="text-pf-faint">Hết hạn ưu đãi — không nhắc lại</span>
      ) : (
        <span className="text-pf-faint">Chưa reply → nhắc lại lúc {short(due)}</span>
      )
    ) : null;
  return (
    <div className="grid gap-1 text-[11.5px]">
      {t.read_at ? (
        <span className="whitespace-nowrap font-semibold text-pf-success">👁 Đã xem {short(t.read_at)}</span>
      ) : t.delivered_at ? (
        <span className="text-pf-muted">Đã tới, chưa xem</span>
      ) : (
        <span className="text-pf-faint">Chưa xem</span>
      )}
      {reminder}
      {t.offer_until && (
        <span className={expired ? "text-pf-faint" : "text-pf-muted"}>
          {expired ? "Ưu đãi đã hết hạn" : "Ưu đãi tới"} {deadlineText(t.offer_until)}
        </span>
      )}
    </div>
  );
}

/** What Haiku made of the reply after Đã xử lý xong. */
const AFTER_DONE: Record<string, { label: string; tone: string }> = {
  confirmed: { label: "Sau xử lý: khách xác nhận ổn", tone: "text-pf-success" },
  more: { label: "Sau xử lý: khách cần thêm — FL reply", tone: "text-pf-warn" },
  unhappy: { label: "Sau xử lý: khách chưa hài lòng — FL reply", tone: "text-pf-danger" },
  other: { label: "Sau xử lý: khách có phản hồi", tone: "text-pf-muted" },
};

/** `focus`: the case just taken up — the screen lands on it, lit */
export function SentTable({ rows, followupHours, notes, focus }: { rows: UrspTarget[]; followupHours: number; notes: Record<string, UrspNote[]>; focus?: string }) {
  const TH = "px-3 py-2 font-semibold";
  const TD = "px-3 py-2 align-top";
  return (
    <div className="overflow-x-auto rounded-pf-card border border-pf-border">
      <table className="w-full text-left text-[12.5px]">
        <thead className="bg-pf-card-hi text-[11px] uppercase tracking-[0.06em] text-pf-faint">
          <tr>
            <th className={TH}>Store</th>
            <th className={TH}>Phân khúc · nguồn</th>
            <th className={TH}>Tin nhắn</th>
            <th className={TH}>Đã xem</th>
            <th className={TH}>Khách phản hồi</th>
            <th className={TH}>Kết quả</th>
            <th className={TH}>Xử lý</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} id={`case-${t.id}`} className={`scroll-mt-20 border-t border-pf-border ${focus === t.id ? "bg-pf-primary/10" : ""}`}>
              <td className={TD}>
                <StoreCell t={t} />
              </td>
              <td className={`${TD} max-w-[240px]`}>
                <SourceCell t={t} />
              </td>
              <td className={TD}>
                <div className="grid gap-1">
                  <span className="whitespace-nowrap text-pf-text">Gửi {short(t.sent_at)}</span>
                  <Msg text={t.message} />
                  {t.followup_sent_at && <Msg text={t.followup_message} label="Xem tin nhắc lại" />}
                  <CrispLink href={t.ticket_link} label="Mở hội thoại tin mời" />
                  <ExistingConversations list={t.conversations} />
                  {t.whatsapp_sent_at ? (
                    <span className="whitespace-nowrap text-[11.5px] text-pf-success">WhatsApp {short(t.whatsapp_sent_at)}</span>
                  ) : t.whatsapp_skipped_at ? (
                    <span className="text-[11.5px] text-pf-faint">Không dùng WhatsApp</span>
                  ) : phonesOf(t).length ? (
                    <Link href={`${HREF}?tab=whatsapp&wa=all&q=${encodeURIComponent(t.store_domain)}`} className="text-[11.5px] font-semibold text-pf-success hover:underline">
                      Gửi WhatsApp →
                    </Link>
                  ) : null}
                </div>
              </td>
              <td className={TD}>
                <Seen t={t} hours={followupHours} />
              </td>
              <td className={`${TD} max-w-[300px]`}>
                {t.replied_at ? (
                  <div className="grid gap-1">
                    <span className="whitespace-nowrap text-pf-success">
                      {short(t.last_reply_at ?? t.replied_at)}
                      {t.replies > 1 ? <span className="text-pf-muted"> · {t.replies} tin</span> : null}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {t.reply_intent && <Pill tone={t.reply_intent === "agree" ? "ok" : t.reply_intent === "decline" ? "bad" : "muted"}>{INTENT_LABEL[t.reply_intent]}</Pill>}
                      {t.mood && <Pill tone={t.mood === "happy" ? "ok" : t.mood === "unhappy" ? "bad" : "muted"}>{MOOD_LABEL[t.mood]}</Pill>}
                    </div>
                    {t.last_reply_text && <div className="line-clamp-4 text-[11.5px] text-pf-body">{t.last_reply_text}</div>}
                    {t.mood_note && <div className="text-[11px] italic text-pf-muted">{t.mood_note}</div>}
                    {t.mentioned_at && <span className="text-[11px] text-pf-faint">Đã note mention Logan</span>}
                    {t.reply_intent === "agree" &&
                      (t.slack_at ? (
                        <span className="text-[11px] text-pf-faint">Đã báo Slack {short(t.slack_at)}</span>
                      ) : (
                        <span className="text-[11px] text-pf-warn">Chưa báo Slack — Cài đặt › Báo Slack</span>
                      ))}
                  </div>
                ) : (
                  <span className="text-pf-faint">—</span>
                )}
              </td>
              <td className={TD}>
                <div className="grid gap-1 text-[11.5px]">
                  {t.upgraded_at ? (
                    <span className="text-pf-success">
                      Nâng cấp {short(t.upgraded_at)}
                      <br />
                      <b className="font-semibold">{upgradePath(t)}</b>
                      <br />
                      <b className="font-semibold">
                        {t.done_at || t.closed_at
                          ? t.done_at && t.upgraded_at < t.done_at
                            ? "Case đã xử lý (nâng cấp trước khi xử lý xong)"
                            : "Sau xử lý"
                          : t.read_at && t.read_at <= t.upgraded_at
                            ? "Organic · đã xem tin"
                            : "Thường · chưa xem tin"}
                      </b>
                    </span>
                  ) : (
                    <span className="text-pf-faint">Chưa nâng cấp{t.pf_plan ? ` · ${t.pf_plan}` : ""}</span>
                  )}
                  {t.reviewed_at ? (
                    <span className="text-pf-success">
                      Review {t.app_review ?? 5}★ {short(t.reviewed_at)}
                      {t.done_at && t.reviewed_at >= t.done_at ? " (sau xử lý)" : ""}
                    </span>
                  ) : t.first_review !== null && t.first_review >= 5 ? (
                    <span className="text-pf-muted">5★ từ trước</span>
                  ) : (
                    <span className="text-pf-faint">Chưa review{t.app_review ? ` · ${t.app_review}★` : ""}</span>
                  )}
                  {t.review_ask_status === "sent" && t.review_asked_at && <span className="text-pf-success">⭐ Đã xin review {short(t.review_asked_at)}</span>}
                  {t.review_ask_status === "skipped" && <span className="text-pf-muted">Không xin review (support đã xin / segment chặn)</span>}
                  {t.review_ask_status === "failed" && <span className="text-pf-danger">Xin review lỗi: {t.review_ask_error}</span>}
                  {t.done_at && t.after_done_read && <span className={AFTER_DONE[t.after_done_read]?.tone ?? "text-pf-muted"}>{AFTER_DONE[t.after_done_read]?.label ?? t.after_done_read}</span>}
                  {t.uninstalled_at && <span className="text-pf-warn">Gỡ app {short(t.uninstalled_at)}</span>}
                  <TrackButton id={t.id} />
                </div>
              </td>
              <td className={TD}>
                <DoneButton
                  id={t.id}
                  pic={t.pic}
                  review5={t.review5_at ? { by: t.review5_by, at: short(t.review5_at) } : null}
                  done={t.done_at ? { by: t.done_by, at: short(t.done_at) } : null}
                  working={t.working_at ? { by: t.working_by, at: short(t.working_at) } : null}
                  dismissed={t.dismissed_at ? { by: t.dismissed_by, at: short(t.dismissed_at), reason: t.dismiss_reason } : null}
                  closed={t.closed_at ? { by: t.closed_by, at: short(t.closed_at) } : null}
                  reviewAsked={t.review_ask_status === "sent" || t.review_ask_status === "skipped"}
                />
                {/* no notes on a case nobody has taken yet (Khách phản hồi) */}
                {(t.working_at || t.done_at || t.dismissed_at || t.closed_at) && (
                  <div className="mt-2">
                  {/* keyed on open: a <details> keeps whatever it was when the row moves from tab to tab, so it starts over open */}
                  <CaseNotes
                    key={t.working_at || t.done_at ? "open" : "shut"}
                    id={t.id}
                    open={!!(t.working_at || t.done_at) && !t.dismissed_at}
                    notes={(notes[t.id] ?? []).map((n) => ({
                      id: n.id,
                      stage: STAGE_LABEL[n.stage] ?? n.stage,
                      text: unnumbered(n.text),
                      by: n.by.replace(/^admin:/, ""),
                      at: short(n.at),
                      customer: n.kind === "customer",
                      auto: n.kind === "auto",
                    }))}
                  />
                  </div>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={7} className="px-3 py-8 text-center text-pf-faint">
                Không có store nào ở đây.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function QueueSection({ title, note, list, empty }: { title: string; note: string; list: { rows: UrspTarget[]; total: number }; empty: string }) {
  return (
    <section className="grid gap-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-[14px] font-semibold text-pf-text">
          {title} <span className="text-pf-muted">({list.total})</span>
        </h3>
        <span className="text-[12px] text-pf-faint">{note}</span>
      </div>
      {list.rows.length ? <Queue rows={list.rows} /> : <EmptyState>{empty}</EmptyState>}
      {list.total > list.rows.length && <p className="text-[12px] text-pf-faint">Đang hiện {list.rows.length}/{list.total} — lọc để xem phần còn lại.</p>}
    </section>
  );
}

/** One card per message waiting — a sent row is here for its reminder. */
function Queue({ rows }: { rows: UrspTarget[] }) {
  return (
    <div className="grid gap-3">
      {rows.map((t) => (
        <QueueCard key={t.id} t={t} />
      ))}
    </div>
  );
}

function QueueCard({ t }: { t: UrspTarget }) {
  const followup = t.status === "sent";
  const status = followup ? (t.followup_status ?? "") : t.status;
  const error = followup ? t.followup_error : t.error;
  return (
    <article className="grid gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4 lg:grid-cols-[320px_1fr]">
      <div className="grid content-start gap-2">
        <StoreCell t={t} />
        <SourceCell t={t} />
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {followup && <Pill tone="warn">Tin nhắc lại</Pill>}
          <Pill tone={status === "failed" ? "bad" : status === "pending" ? "primary" : "muted"}>{STATUS_LABEL[status] ?? status}</Pill>
          {t.wait_until && <span className="text-pf-muted">đợi hội thoại yên tới {short(t.wait_until)}</span>}
          {!followup && <span className="text-pf-muted">sẽ mở hội thoại mới (qua email)</span>}
        </div>
        {!followup && <ExistingConversations list={t.conversations ?? (t.session_id ? [{ session_id: t.session_id, link: t.ticket_link }] : [])} />}
        {followup && (
          <p className="text-[11.5px] text-pf-muted">
            Tin mời gửi {short(t.sent_at)} · khách xem {short(t.read_at)} · chưa trả lời
          </p>
        )}
        {error && <p className="text-[12px] text-pf-danger">{error}</p>}
        {followup && <CrispLink href={t.ticket_link} label="Mở hội thoại tin mời" />}
      </div>
      <QueueActions id={t.id} status={status} message={(followup ? t.followup_message : t.message) ?? ""} followup={followup} />
    </article>
  );
}

export function SkippedTable({ rows }: { rows: UrspTarget[] }) {
  const TH = "px-3 py-2 font-semibold";
  const TD = "px-3 py-2 align-top";
  return (
    <div className="overflow-x-auto rounded-pf-card border border-pf-border">
      <table className="w-full text-left text-[12.5px]">
        <thead className="bg-pf-card-hi text-[11px] uppercase tracking-[0.06em] text-pf-faint">
          <tr>
            <th className={TH}>Store</th>
            <th className={TH}>Phân khúc · nguồn</th>
            <th className={TH}>Lý do bị loại</th>
            <th className={TH}>Lúc</th>
            <th className={TH}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-pf-border">
              <td className={TD}>
                <StoreCell t={t} />
              </td>
              <td className={`${TD} max-w-[260px]`}>
                <SourceCell t={t} />
              </td>
              <td className={TD}>
                <Pill tone="warn">{SKIP_REASONS[t.skip_code as keyof typeof SKIP_REASONS] ?? t.skip_code ?? "—"}</Pill>
                {t.skip_reason && t.skip_reason !== SKIP_REASONS[t.skip_code as keyof typeof SKIP_REASONS] && (
                  <div className="mt-1 text-[11.5px] text-pf-muted">{t.skip_reason}</div>
                )}
              </td>
              <td className={`${TD} whitespace-nowrap text-pf-muted`}>{short(t.created_at)}</td>
              <td className={TD}>
                <div className="grid justify-items-start gap-1">
                  {t.ticket_link && <CrispLink href={t.ticket_link} label="Mở ticket" />}
                  {t.skip_code !== "no_domain" && <SendAnyway id={t.id} />}
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={5} className="px-3 py-8 text-center text-pf-faint">
                Không có store nào bị loại.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
