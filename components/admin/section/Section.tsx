import Link from "next/link";
import type { ReactNode } from "react";

/* ==========================================================================
   One format for every workflow screen (Upsell Collection Pages 2, Upsell
   Build 2 pages, Upsell Responsive, Feedback New Feature, Radar Sold Out),
   top to bottom:

     AdminShell header   title · one-line subtitle · actions: Báo cáo, then
                         the run buttons (Tạm dừng / Bắt đầu / Cập nhật ngay)
     RunStatus           running or paused, the mode, the last run; how each
                         source went folds away under "Chi tiết lần chạy"
     FunnelTiles         the numbers that matter, each opening its list
     SectionTabs         the lists, with their counts, and a search box
     the tab's body      Panel cards, tables, EmptyState, Pager
     HowItWorks          how the workflow runs — folded, at the bottom

   Server components (no hooks), so a page renders them as it is.
   ========================================================================== */

export const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 1000) / 10}%` : "—");
export const fmt = (n: number) => n.toLocaleString("vi-VN");

/* ---------------------------------------------------------------- status */

/** Running or paused, and what the last run did. `on` null: a workflow with no start / pause. */
export function RunStatus({
  on,
  text,
  pills,
  children,
  details,
  detailsLabel = "Chi tiết lần chạy",
  detailsWarn = false,
}: {
  on: boolean | null;
  text?: ReactNode;
  pills?: ReactNode;
  /** a line or two under the first: the last run */
  children?: ReactNode;
  /** folded away; opened only when needed */
  details?: ReactNode;
  detailsLabel?: string;
  /** "· có lỗi" on the line that opens the details */
  detailsWarn?: boolean;
}) {
  return (
    <section className="grid gap-2 rounded-pf-card border border-pf-border bg-pf-card px-5 py-3.5 text-[12.5px] text-pf-body">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {on !== null && (
          <span className={`inline-flex items-center gap-2 text-[13px] font-semibold ${on ? "text-pf-success" : "text-pf-warn"}`}>
            <span className="relative grid size-2 place-items-center" aria-hidden>
              {on && <span className="absolute size-2 animate-ping rounded-full bg-pf-success/60 motion-reduce:hidden" />}
              <span className={`size-2 rounded-full ${on ? "bg-pf-success" : "bg-pf-warn"}`} />
            </span>
            {on ? "Đang chạy" : "Đang tạm dừng"}
          </span>
        )}
        {text && <span className="text-pf-muted">{text}</span>}
        {pills}
      </div>
      {children && <div className="grid gap-1 text-[12px] text-pf-faint">{children}</div>}
      {details && (
        <details className="text-pf-muted">
          <summary className="cursor-pointer select-none text-[12.5px] font-semibold hover:text-pf-text">
            {detailsLabel}
            {detailsWarn && <span className="font-normal text-pf-warn"> · có lỗi</span>}
          </summary>
          <div className="mt-1 grid gap-1">{details}</div>
        </details>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- numbers */

export type Tile = { key: string; label: string; n: number | string; note?: ReactNode; href?: string; active?: boolean; tone?: "bad" | "warn" };

/** The numbers that matter, in one strip: each a big figure over its name; one with `href` opens its list (the open one underlined). */
export function FunnelTiles({ tiles, title }: { tiles: Tile[]; title?: ReactNode }) {
  return (
    <section className="grid gap-2">
      {title && <h3 className="font-display text-[14px] font-semibold text-pf-text">{title}</h3>}
      <div className="flex flex-wrap items-start gap-x-9 gap-y-4 rounded-pf-card border border-pf-border bg-pf-card px-5 py-4">
        {tiles.map((t) => {
          const inner = (
            <>
              <span
                className={`font-mono text-[26px] font-medium leading-none tracking-[-0.03em] tabular-nums ${
                  t.tone === "bad" ? "text-pf-danger" : t.tone === "warn" ? "text-pf-warn" : "text-pf-text"
                }`}
              >
                {typeof t.n === "number" ? fmt(t.n) : t.n}
              </span>
              <span className="text-[12px] text-pf-muted">{t.label}</span>
              {t.note && <span className="text-[11.5px] text-pf-faint">{t.note}</span>}
            </>
          );
          const cls = "grid min-w-[84px] content-start gap-1 border-b-2 pb-1.5";
          return t.href ? (
            <Link
              key={t.key}
              href={t.href}
              aria-current={t.active ? "true" : undefined}
              className={`${cls} transition-colors ${t.active ? "border-pf-primary-hi" : "border-transparent hover:border-pf-border-hi"}`}
            >
              {inner}
            </Link>
          ) : (
            <div key={t.key} className={`${cls} border-transparent`}>
              {inner}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- tabs */

export type SectionTab = {
  id: string;
  label: string;
  href: string;
  count?: number;
  /** urgent: work waiting (amber when > 0); broken: something failed (red when > 0) */
  tone?: "urgent" | "broken";
  /** a second chip, e.g. "3 chờ duyệt" */
  extra?: ReactNode;
};

/** The lists, underlined, with their counts — and a search box on the right. */
export function SectionTabs({
  tabs,
  current,
  search,
  id,
}: {
  tabs: SectionTab[];
  current: string | null;
  search?: { action: string; q?: string; hidden?: Record<string, string | undefined>; placeholder?: string };
  id?: string;
}) {
  return (
    <nav id={id} aria-label="Danh sách" className="flex scroll-mt-4 flex-wrap items-end gap-1 border-b border-pf-border">
      {tabs.map((t) => {
        const on = t.id === current;
        const n = t.count;
        const chip =
          n === undefined
            ? null
            : t.tone === "broken" && n > 0
              ? "bg-pf-danger text-white"
              : t.tone === "urgent" && n > 0
                ? "bg-pf-warn/20 text-pf-warn"
                : "bg-pf-card-hi text-pf-muted";
        return (
          <Link
            key={t.id}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13.5px] font-semibold transition-colors ${
              on ? "border-pf-primary-hi text-pf-text" : "border-transparent text-pf-muted hover:text-pf-text"
            }`}
          >
            {t.label}
            {chip && <span className={`rounded-pf-pill px-1.5 font-mono text-[11px] tabular-nums ${chip}`}>{fmt(n ?? 0)}</span>}
            {t.extra}
          </Link>
        );
      })}
      {search && (
        <form className="mb-1 ml-auto" action={search.action}>
          {Object.entries(search.hidden ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <input
            name="q"
            defaultValue={search.q}
            placeholder={search.placeholder ?? "Tìm store"}
            aria-label="Tìm"
            className="h-8 w-[220px] rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 text-[12.5px] text-pf-text outline-none transition-colors focus:border-pf-primary-hi"
          />
        </form>
      )}
    </nav>
  );
}

/* ---------------------------------------------------------------- body */

/** A card with a heading, a note beside it, and actions on the right. */
export function Panel({ title, note, actions, children, className = "" }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={`grid gap-2 rounded-pf-card border border-pf-border bg-pf-card p-4 text-[12.5px] text-pf-body ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-0.5">
            {title && <h3 className="font-display text-[14px] font-semibold text-pf-text">{title}</h3>}
            {note && <p className="text-[12px] text-pf-muted">{note}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Nothing in a list. */
export function EmptyState({ children = "Không có store nào ở đây." }: { children?: ReactNode }) {
  return <p className="rounded-pf-card border border-dashed border-pf-border p-6 text-center text-[13px] text-pf-muted">{children}</p>;
}

/** "120 store · Trang 2/6 · ← Trước · Sau →" */
export function Pager({ list, href, unit = "store" }: { list: { total: number; page: number; pages: number }; href: (p: number) => string; unit?: string }) {
  return (
    <div className="flex items-center justify-between text-[12.5px] text-pf-muted">
      <span>
        <span className="font-mono tabular-nums text-pf-body">{fmt(list.total)}</span> {unit}
      </span>
      {list.pages > 1 && (
        <div className="flex items-center gap-2">
          {list.page > 1 && (
            <Link className="rounded-pf-md border border-pf-border px-3 py-1 hover:text-pf-text" href={href(list.page - 1)}>
              ← Trước
            </Link>
          )}
          <span>
            Trang <span className="font-mono tabular-nums">{list.page}/{list.pages}</span>
          </span>
          {list.page < list.pages && (
            <Link className="rounded-pf-md border border-pf-border px-3 py-1 hover:text-pf-text" href={href(list.page + 1)}>
              Sau →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/** How the workflow runs — folded, at the bottom of the screen. */
export function HowItWorks({ title = "Cách hoạt động", children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <details className="rounded-pf-card border border-pf-border bg-pf-card p-4 text-[12.5px] text-pf-body">
      <summary className="cursor-pointer font-display text-[14px] font-semibold text-pf-text">{title}</summary>
      <div className="mt-3 grid gap-2">{children}</div>
    </details>
  );
}

/* ---------------------------------------------------------------- Crisp */

export type ExistingConversation = { session_id: string; link: string | null; subject?: string | null; updated_at?: string | null };

/**
 * The Crisp conversations the customer already had. Shown so the team knows
 * them; an offer or an introduction never goes in them — it opens a new one.
 */
export function ExistingConversations({ list, max = 3 }: { list: ExistingConversation[] | null | undefined; max?: number }) {
  const all = list ?? [];
  if (!all.length) return <span className="text-[11.5px] text-pf-faint">Chưa có hội thoại Crisp nào trước đó</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-pf-muted">
      <span>Đã có {all.length} hội thoại:</span>
      {all.slice(0, max).map((c, i) =>
        c.link ? (
          <a key={c.session_id} href={c.link} target="_blank" rel="noreferrer" className="text-pf-primary-hi hover:underline" title={c.subject ?? undefined}>
            {c.subject?.trim() ? c.subject.trim().slice(0, 28) : `#${i + 1}`}
            {c.updated_at ? ` · ${c.updated_at.slice(5, 10).split("-").reverse().join("/")}` : ""}
          </a>
        ) : null,
      )}
      {all.length > max && <span className="text-pf-faint">+{all.length - max}</span>}
    </span>
  );
}
