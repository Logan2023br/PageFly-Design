import Link from "next/link";
import { CrispLink, Pill, PhoneLine, WhatsappMark, WhatsappMessage } from "@/components/admin/upsell/bits";
import { EmptyState } from "@/components/admin/section/Section";
import { BASE } from "./Chrome";
import { SSU_WHATSAPP, type MessageListRow, type SsuWhatsappPart } from "@/lib/storeSetUpsell/queries";
import { SSU_KIND_LABEL } from "@/lib/storeSetUpsell/types";
import { whatsappText } from "@/lib/upsell/format";

/* ==========================================================================
   Upsell Collection Pages — WhatsApp, sent by hand. Every care message that
   went out on Crisp (asking whether the pages need any edits, the days of
   free editing left, …), with the store's number and the same text written
   for WhatsApp: no **, links in full. Copy, send from your phone, mark it —
   the mark is all this screen records. As Upsell Responsive's WhatsApp tab.
   ========================================================================== */

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }) : "—";

export function SsuWhatsappNav({ current, counts, q }: { current: SsuWhatsappPart; counts: Record<SsuWhatsappPart, number>; q?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {(Object.keys(SSU_WHATSAPP) as SsuWhatsappPart[]).map((k) => {
        const on = k === current;
        const href = `${BASE}?tab=whatsapp${k === "todo" ? "" : `&wa=${k}`}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
        return (
          <Link
            key={k}
            href={href}
            aria-current={on ? "true" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-pf-pill border px-3 py-1 text-[12.5px] font-semibold transition-colors ${
              on ? "border-pf-success/40 bg-pf-success/15 text-pf-success" : "border-pf-border text-pf-muted hover:text-pf-text"
            }`}
          >
            {SSU_WHATSAPP[k].label}
            <span className="text-[11px] font-normal opacity-80">{counts[k] ?? 0}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function SsuWhatsappList({ rows }: { rows: MessageListRow[] }) {
  if (!rows.length) return <EmptyState />;
  return (
    <div className="grid gap-3">
      {rows.map((m) => (
        <SsuWhatsappCard key={m.id} m={m} />
      ))}
    </div>
  );
}

function SsuWhatsappCard({ m }: { m: MessageListRow }) {
  const text = whatsappText(m.content);
  const phone = m.phone?.trim() || null;
  return (
    <article className="grid gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4 lg:grid-cols-[320px_1fr]">
      <div className="grid content-start gap-2 text-[12.5px]">
        <div className="grid gap-0.5">
          <span className="font-semibold text-pf-text">{m.store_name || m.store_domain}</span>
          <span className="text-[11.5px] text-pf-faint">{m.store_domain}</span>
          {m.email && <span className="text-[11.5px] text-pf-faint">{m.email}</span>}
          {m.pf_plan && <span className="text-[11.5px] text-pf-muted">PF {m.pf_plan}</span>}
        </div>

        <div className="grid gap-1 rounded-pf-md border border-pf-border bg-pf-bg-deep p-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-pf-faint">Số điện thoại · bấm để copy</span>
          {phone ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[74px] shrink-0 text-[11px] text-pf-faint">Store (AC2)</span>
              <PhoneLine phone={phone} />
            </div>
          ) : (
            <span className="text-[12px] text-pf-faint">AC2 không có số của store này.</span>
          )}
          {phone && !/^(\+|00)/.test(phone) && (
            <span className="text-[11px] text-pf-warn">Số không có mã quốc gia (+…) — thêm mã nước trước khi nhắn WhatsApp.</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <Pill tone="primary">{SSU_KIND_LABEL[m.kind]}</Pill>
          <span className="text-pf-muted">Crisp {fmt(m.sent_at)}</span>
          {m.read_at ? <span className="text-pf-success">· đã xem</span> : <span className="text-pf-faint">· chưa xem</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <CrispLink href={m.ticket_link} label="Mở hội thoại Crisp" />
          <Link href={`${BASE}?tab=all&q=${encodeURIComponent(m.store_domain)}`} className="text-[12px] text-pf-primary-hi hover:underline">
            Xem khách
          </Link>
        </div>
        <WhatsappMark
          url={`/api/admin/collection-pages/store-set-upsell/messages/${m.id}`}
          sentAt={m.whatsapp_sent_at}
          sentBy={m.whatsapp_sent_by}
          skippedAt={m.whatsapp_skipped_at}
          skippedBy={m.whatsapp_skipped_by}
        />
      </div>
      <WhatsappMessage key={text} text={text} phone={phone} rows={14} />
    </article>
  );
}
