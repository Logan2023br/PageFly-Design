import Link from "next/link";
import { CrispLink, Pill, PhoneLine, WhatsappMark, WhatsappMessage } from "@/components/admin/upsell/bits";
import { EmptyState } from "@/components/admin/section/Section";
import { ContactButton } from "./Controls";
import { HREF, SEG_TONE, short } from "./shared";
import { deadlineText, offerUntil, withDeadline } from "@/lib/ursp/core";
import { WHATSAPP, type WhatsappPart } from "@/lib/ursp/queries";
import type { UrspSettings } from "@/lib/ursp/settings";
import { INTENT_LABEL, SEGMENTS, phonesOf, type UrspTarget } from "@/lib/ursp/types";
import { whatsappText } from "@/lib/upsell/format";

/* ==========================================================================
   Upsell Responsive — WhatsApp, sent by hand. Every store messaged on Crisp,
   with the numbers to reach it (the Shopify store's, from AC2, and the one
   the customer gave Crisp) and the same offer written for WhatsApp: no **,
   links in full. Copy the number, copy the message, send it from your
   phone, then mark it — the mark is all this screen records.
   ========================================================================== */

/** The time has come — outside the component: reading the clock is not a render's job. */
const isPast = (at: string) => new Date(at).getTime() <= Date.now();

export function WhatsappNav({ current, counts, q }: { current: WhatsappPart; counts: Record<string, number>; q?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {(Object.keys(WHATSAPP) as WhatsappPart[]).map((k) => {
        const on = k === current;
        const href = `${HREF}?tab=whatsapp${k === "todo" ? "" : `&wa=${k}`}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
        return (
          <Link
            key={k}
            href={href}
            aria-current={on ? "true" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-pf-pill border px-3 py-1 text-[12.5px] font-semibold transition-colors ${
              on ? "border-pf-success/40 bg-pf-success/15 text-pf-success" : "border-pf-border text-pf-muted hover:text-pf-text"
            }`}
          >
            {WHATSAPP[k].label}
            <span className="text-[11px] font-normal opacity-80">{counts[`wa_${k}`] ?? 0}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function WhatsappList({ rows, cfg }: { rows: UrspTarget[]; cfg: UrspSettings }) {
  if (!rows.length) return <EmptyState />;
  return (
    <div className="grid gap-3">
      {rows.map((t) => (
        <WhatsappCard key={t.id} t={t} cfg={cfg} />
      ))}
    </div>
  );
}

function WhatsappCard({ t, cfg }: { t: UrspTarget; cfg: UrspSettings }) {
  const phones = phonesOf(t);
  const until = t.offer_until ?? (t.sent_at ? offerUntil(cfg, new Date(t.sent_at)).toISOString() : null);
  const expired = !!until && isPast(until);
  const text = t.message ? whatsappText(until ? withDeadline(t.message, until) : t.message) : "";
  /* the store's number first; the WhatsApp link opens with it when it is written internationally */
  const main = phones[0]?.phone ?? null;
  return (
    <article id={`case-${t.id}`} className="grid scroll-mt-20 gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4 lg:grid-cols-[320px_1fr]">
      <div className="grid content-start gap-2 text-[12.5px]">
        <div className="grid gap-0.5">
          <span className="font-semibold text-pf-text">{t.store_name || t.store_domain}</span>
          <span className="text-[11.5px] text-pf-faint">{t.store_domain}</span>
          {t.email && <span className="text-[11.5px] text-pf-faint">{t.email}</span>}
          <span className="text-[11.5px] text-pf-muted">{[t.country, t.pf_plan && `PF ${t.pf_plan}`].filter(Boolean).join(" · ")}</span>
        </div>

        <div className="grid gap-1 rounded-pf-md border border-pf-border bg-pf-bg-deep p-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-pf-faint">Số điện thoại · bấm để copy</span>
          {phones.length ? (
            phones.map((p) => (
              <div key={p.phone} className="flex flex-wrap items-center gap-2">
                <span className="w-[74px] shrink-0 text-[11px] text-pf-faint">{p.label}</span>
                <PhoneLine phone={p.phone} />
              </div>
            ))
          ) : (
            <span className="text-[12px] text-pf-faint">{t.contact_checked_at ? "AC2 và Crisp không có số." : "Chưa tìm số — tự tìm ở lần chạy tới."}</span>
          )}
          {phones.length > 0 && !phones.some((p) => /^(\+|00)/.test(p.phone)) && (
            <span className="text-[11px] text-pf-warn">Số không có mã quốc gia (+…) — thêm mã nước trước khi nhắn WhatsApp.</span>
          )}
          <ContactButton id={t.id} none={!phones.length} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <Pill tone={SEG_TONE[t.segment]}>{SEGMENTS[t.segment].label}</Pill>
          <span className="text-pf-muted">Crisp {short(t.sent_at)}</span>
          {t.read_at ? <span className="text-pf-success">· đã xem</span> : <span className="text-pf-faint">· chưa xem</span>}
          {t.replied_at && <span className="text-pf-success">· đã trả lời{t.reply_intent ? ` (${INTENT_LABEL[t.reply_intent]})` : ""}</span>}
        </div>
        {until && (
          <span className={`text-[11.5px] ${expired ? "text-pf-warn" : "text-pf-muted"}`}>
            {expired ? "Ưu đãi trong tin đã hết hạn" : "Ưu đãi trong tin tới"} {deadlineText(until)}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <CrispLink href={t.ticket_link} label="Mở hội thoại tin mời" />
          <Link href={`${HREF}?tab=sent&q=${encodeURIComponent(t.store_domain)}#case-${t.id}`} className="text-[12px] text-pf-primary-hi hover:underline">
            Xem case
          </Link>
        </div>
        <WhatsappMark
          url={`/api/admin/ursp/targets/${t.id}`}
          sentAt={t.whatsapp_sent_at}
          sentBy={t.whatsapp_sent_by}
          skippedAt={t.whatsapp_skipped_at}
          skippedBy={t.whatsapp_skipped_by}
        />
      </div>
      {text ? (
        <WhatsappMessage key={text} text={text} phone={main} rows={14} />
      ) : (
        <p className="text-[12.5px] text-pf-faint">Không có nội dung tin đã gửi.</p>
      )}
    </article>
  );
}
