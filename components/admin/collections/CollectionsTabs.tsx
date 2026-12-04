"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../../ui";
import type { CollectionLeadRecord, CollectionOrderRecord, CollectionSetRecord } from "@/lib/db/types";
import { CollectionLeads } from "./CollectionLeads";
import { CollectionOrders } from "./CollectionOrders";
import { CollectionSetsAdmin } from "./CollectionSetsAdmin";
import { ClaudeBuild } from "./ClaudeBuild";
import { ClaudeReview } from "./ClaudeReview";

/* Sets and the orders for them, one screen. The Orders tab counts what is
   still waiting, because that is the number somebody opens it to act on. */
export type Tab = "sets" | "build" | "review" | "orders" | "leads";
export const COLLECTION_TABS: Tab[] = ["sets", "build", "review", "orders", "leads"];

/* Which tabs show is each viewer's own choice (Cài đặt), kept in their
   browser: Sets always shows; the others can be hidden. */
const HIDDEN_KEY = "pfd-collections-hidden-tabs";
const hiddenListeners = new Set<() => void>();
function readHidden(): string {
  try {
    return localStorage.getItem(HIDDEN_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeHidden(list: Hideable[]) {
  try {
    localStorage.setItem(HIDDEN_KEY, list.join(","));
  } catch {}
  hiddenListeners.forEach((f) => f());
}
/* the tabs, and the two buttons beside them (Referral, Analytics) */
type Hideable = Tab | "referral" | "analytics";
const HIDEABLE: string[] = [...COLLECTION_TABS, "referral", "analytics"];

function useHiddenTabs(): Hideable[] {
  const raw = useSyncExternalStore(
    (f) => (hiddenListeners.add(f), () => hiddenListeners.delete(f)),
    readHidden,
    () => "",
  );
  return raw.split(",").filter((t): t is Hideable => HIDEABLE.includes(t) && t !== "sets");
}

export function CollectionsTabs({
  sets,
  missing,
  orders: initialOrders,
  ordersError,
  leads,
  referralsToCheck,
  tab: initialTab,
}: {
  sets: CollectionSetRecord[];
  missing: string[];
  orders: CollectionOrderRecord[];
  ordersError: string | null;
  leads: CollectionLeadRecord[];
  /** referrals waiting for the team — shown on the Referral button */
  referralsToCheck: number;
  tab: Tab;
}) {
  const [tab, setTab] = useState(initialTab);
  const hidden = useHiddenTabs();
  const [config, setConfig] = useState(false);
  const configBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!config) return;
    const away = (e: MouseEvent) => configBox.current && !configBox.current.contains(e.target as Node) && setConfig(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [config]);
  /* a hidden tab that is open (from a link) still shows; hiding the open one goes back to Sets */
  const shown = (id: Hideable) => id === "sets" || !hidden.includes(id);
  const current: Tab = shown(tab) ? tab : "sets";
  const [orders, setOrders] = useState(initialOrders);
  const pending = orders.filter((o) => o.status === "pending").length;

  const button = (id: Tab, label: string, badge?: number, warn = false) => (
    <button
      type="button"
      role="tab"
      aria-selected={current === id}
      onClick={() => {
        setTab(id);
        /* In the URL, so a reload or a shared link lands on the same tab. */
        window.history.replaceState(null, "", id === "build" ? "?" : `?tab=${id}`);
      }}
      className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-[14px] font-semibold transition-colors ${
        current === id ? "border-pf-primary-hi text-pf-text" : "border-transparent text-pf-muted hover:text-pf-text"
      }`}
    >
      {label}
      {badge !== undefined && badge > 0 ? (
        <span
          className={`rounded-pf-pill px-1.5 font-mono text-[11px] tabular-nums ${
            warn ? "bg-pf-warn/20 text-pf-warn" : "bg-pf-card-hi text-pf-muted"
          }`}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );

  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-pf-border">
        <div role="tablist" aria-label="Collection pages" className="flex items-end gap-1">
          {TAB_LIST.filter((t) => shown(t.id)).map((t) =>
            button(t.id, t.label, t.id === "sets" ? sets.length : t.id === "orders" ? pending : t.id === "leads" ? leads.length : undefined, t.id === "orders"),
          )}
        </div>
        {/* A screen of its own rather than a third tab: it has its own window,
            its own day and its own refresh, none of which mean anything to a
            list of sets. */}
        <div className="flex items-center gap-2 pb-2">
        <div ref={configBox} className="relative">
          <button
            type="button"
            onClick={() => setConfig(!config)}
            aria-expanded={config}
            className={`inline-flex h-9 items-center gap-2 rounded-pf-md border px-3 text-[13px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text ${config ? "border-pf-primary-hi" : "border-pf-border"}`}
          >
            <Icon name="Settings" size={15} />
            Cài đặt
          </button>
          {config && (
            <div className="absolute right-0 top-full z-30 mt-1.5 grid w-[240px] gap-1 rounded-pf-md border border-pf-border-hi bg-pf-bg-alt p-2 shadow-pf-float">
              <p className="px-2 pb-1 pt-0.5 text-[12px] text-pf-muted">Tab hiện trên trang này</p>
              {TAB_LIST.map((t) => (
                <label key={t.id} className={`flex items-center gap-2.5 rounded-pf-sm px-2 py-1.5 text-[13px] ${t.id === "sets" ? "text-pf-faint" : "cursor-pointer text-pf-text hover:bg-pf-card-hi"}`}>
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-pf-primary)]"
                    checked={shown(t.id)}
                    disabled={t.id === "sets"}
                    onChange={(e) => writeHidden(e.target.checked ? hidden.filter((h) => h !== t.id) : [...hidden, t.id])}
                  />
                  {t.label}
                  {t.id === "sets" && <span className="ml-auto text-[11px]">luôn hiện</span>}
                </label>
              ))}
              <p className="mt-1 border-t border-pf-border px-2 pb-1 pt-2 text-[12px] text-pf-muted">Nút bên cạnh</p>
              {BUTTON_LIST.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-2.5 rounded-pf-sm px-2 py-1.5 text-[13px] text-pf-text hover:bg-pf-card-hi">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-pf-primary)]"
                    checked={shown(t.id)}
                    onChange={(e) => writeHidden(e.target.checked ? hidden.filter((h) => h !== t.id) : [...hidden, t.id])}
                  />
                  {t.label}
                </label>
              ))}
            </div>
          )}
        </div>
        {shown("referral") && (
        <Link
          href="/design/admin/collections/referrals"
          className="inline-flex h-9 items-center gap-2 rounded-pf-md border border-pf-border px-3.5 text-[13px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text"
        >
          <Icon name="Gift" size={15} className="text-pf-warn" />
          Referral
          {referralsToCheck > 0 && (
            <span className="rounded-pf-pill bg-pf-warn/25 px-1.5 text-[11px] text-pf-warn">{referralsToCheck}</span>
          )}
        </Link>
        )}
        {shown("analytics") && (
        <Link
          href="/design/admin/collections/analytics"
          className="inline-flex h-9 items-center gap-2 rounded-pf-md border border-pf-border px-3.5 text-[13px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text"
        >
          <Icon name="TrendingUp" size={15} className="text-pf-primary-hi" />
          Analytics
        </Link>
        )}
        </div>
      </div>
      {current === "sets" ? (
        <CollectionSetsAdmin initial={sets} missing={missing} />
      ) : current === "build" ? (
        <ClaudeBuild standalone />
      ) : current === "review" ? (
        <ClaudeReview
          standalone
          sets={sets.map((s) => {
            const why = s.visibility === "hidden" ? "đang ẩn" : s.access === "paid" ? "bộ trả phí" : !s.pages.some((p) => p.pageflySize !== null) ? "chưa có .pagefly" : undefined;
            return { slug: s.slug, name: s.name, reviewable: !why, why, reviewed: !!s.review?.doneAt };
          })}
        />
      ) : current === "orders" ? (
        <CollectionOrders orders={orders} onChange={setOrders} loadError={ordersError} />
      ) : (
        <CollectionLeads leads={leads} />
      )}
    </div>
  );
}

const TAB_LIST: { id: Tab; label: string }[] = [
  { id: "build", label: "Claude Build" },
  { id: "sets", label: "Sets" },
  { id: "review", label: "Claude Review" },
  { id: "orders", label: "Orders" },
  { id: "leads", label: "Leads" },
];

const BUTTON_LIST: { id: "referral" | "analytics"; label: string }[] = [
  { id: "referral", label: "Referral" },
  { id: "analytics", label: "Analytics" },
];
