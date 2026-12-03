import Link from "next/link";
import { FIELD } from "@/components/admin/fieldClass";
import { OUTCOME, SEEN, type UrspFilters, type UrspTab } from "@/lib/ursp/queries";
import { INTENT_LABEL, MOOD_LABEL, SKIP_REASONS } from "@/lib/ursp/types";
import { HREF } from "./shared";

/* The filter bar above every list: search, segment, dates, and each tab's own. */

export function Filters({ tab, f }: { tab: UrspTab; f: UrspFilters }) {
  return (
    /* the reset gives fields `font: inherit`, which beats FIELD's text size: the form sets it */
    <form method="get" className="flex flex-wrap items-end gap-2 text-[13px]">
      {tab !== "overview" && <input type="hidden" name="tab" value={tab} />}
      <input name="q" defaultValue={f.q} placeholder="Domain, tên store, email, SĐT…" className={`${FIELD} w-[220px]!`} aria-label="Tìm" />
      {tab !== "overview" && (
        <select name="seg" defaultValue={f.seg ?? ""} className={`${FIELD} w-[160px]!`} aria-label="Phân khúc">
          <option value="">Mọi phân khúc</option>
          <option value="recap">Recap</option>
          <option value="active">Active</option>
        </select>
      )}
      <label className="grid gap-0.5">
        <span className="text-[11px] text-pf-faint">Từ ngày</span>
        <input type="date" name="from" defaultValue={f.from} className={`${FIELD} w-[150px]!`} />
      </label>
      <label className="grid gap-0.5">
        <span className="text-[11px] text-pf-faint">Đến</span>
        <input type="date" name="to" defaultValue={f.to} className={`${FIELD} w-[150px]!`} />
      </label>
      {tab === "whatsapp" && <input type="hidden" name="wa" value={f.wa ?? "todo"} />}
      {tab === "skipped" && (
        <select name="reason" defaultValue={f.reason ?? ""} className={`${FIELD} w-[240px]!`} aria-label="Lý do">
          <option value="">Mọi lý do</option>
          {Object.entries(SKIP_REASONS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      )}
      {(tab === "agreed" || tab === "working" || tab === "done" || tab === "closed" || tab === "upgraded" || tab === "review5" || tab === "dismissed" || tab === "sent") && (
        <>
          <select name="variant" defaultValue={f.variant ?? ""} className={`${FIELD} w-[150px]!`} aria-label="Bản tin">
            <option value="">Mọi bản tin</option>
            <option value="A">Bản A</option>
            <option value="B">Bản B</option>
          </select>
          <select name="outcome" defaultValue={f.outcome ?? ""} className={`${FIELD} w-[200px]!`} aria-label="Kết quả">
            <option value="">Mọi kết quả</option>
            {Object.entries(OUTCOME).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <select name="seen" defaultValue={f.seen ?? ""} className={`${FIELD} w-[210px]!`} aria-label="Trạng thái xem">
            <option value="">Mọi trạng thái xem</option>
            {Object.entries(SEEN).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <select name="intent" defaultValue={f.intent ?? ""} className={`${FIELD} w-[150px]!`} aria-label="Ý khách">
            <option value="">Mọi ý khách</option>
            {Object.entries(INTENT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select name="mood" defaultValue={f.mood ?? ""} className={`${FIELD} w-[160px]!`} aria-label="Hài lòng">
            <option value="">Mọi mức hài lòng</option>
            {Object.entries(MOOD_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </>
      )}
      <button type="submit" className="h-[38px] rounded-pf-md bg-pf-primary px-4 text-[13px] font-semibold text-white hover:bg-pf-primary-hi">
        Lọc
      </button>
      <Link href={tab === "overview" ? HREF : `${HREF}?tab=${tab}`} className="h-[38px] px-2 py-2 text-[12.5px] text-pf-faint hover:text-pf-text">
        Xoá lọc
      </Link>
    </form>
  );
}
