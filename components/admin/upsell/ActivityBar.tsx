"use client";

import { Icon } from "../../ui";
import { useFolded } from "../collections/shared";
import { FunnelTiles } from "../section/Section";

/* ==========================================================================
   Thống kê nhanh — above the filters on every list tab: of the leads whose
   pages went out, how many viewed, downloaded, read, replied, got WhatsApp.
   Each number opens Theo dõi tất cả filtered to those leads. The arrow on the
   right folds it away; the choice is remembered in this browser.
   ========================================================================== */

export type ActivityItem = { key: string; label: string; n: number };

export function ActivityBar({ sent, items }: { sent: number; items: ActivityItem[] }) {
  const [folded, toggle] = useFolded("bpu-activity");
  const open = !folded;
  const pct = (n: number) => (sent ? `${Math.round((n / sent) * 100)}%` : "—");

  return (
    <section className="rounded-pf-card border border-pf-border bg-pf-card">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <span className="text-[13px] font-semibold text-pf-text">Thống kê nhanh</span>
        <span className="text-[12px] text-pf-muted">
          {sent} lead đã gửi page
          {!open && items.length > 0 && <> · {items.slice(0, 3).map((i) => `${i.label} ${i.n}`).join(" · ")}</>}
        </span>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} className="ml-auto text-pf-muted" />
      </button>
      {open && (
        <div className="border-t border-pf-border p-3">
          <FunnelTiles tiles={items.map((i) => ({ key: i.key, label: i.label, n: i.n, note: `${pct(i.n)} lead đã gửi`, href: `/design/admin/upsell?tab=tracking&act=${i.key}` }))} />
        </div>
      )}
    </section>
  );
}
