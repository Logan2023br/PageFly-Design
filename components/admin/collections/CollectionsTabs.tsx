"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "../../ui";
import type { CollectionLeadRecord, CollectionOrderRecord, CollectionSetRecord } from "@/lib/db/types";
import { CollectionLeads } from "./CollectionLeads";
import { CollectionOrders } from "./CollectionOrders";
import { CollectionSetsAdmin } from "./CollectionSetsAdmin";

/* Sets and the orders for them, one screen. The Orders tab counts what is
   still waiting, because that is the number somebody opens it to act on. */
type Tab = "sets" | "orders" | "leads";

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
  const [orders, setOrders] = useState(initialOrders);
  const pending = orders.filter((o) => o.status === "pending").length;

  const button = (id: Tab, label: string, badge?: number, warn = false) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => {
        setTab(id);
        /* In the URL, so a reload or a shared link lands on the same tab. */
        window.history.replaceState(null, "", id === "sets" ? "?" : `?tab=${id}`);
      }}
      className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-[14px] font-semibold transition-colors ${
        tab === id ? "border-pf-primary-hi text-pf-text" : "border-transparent text-pf-muted hover:text-pf-text"
      }`}
    >
      {label}
      {badge !== undefined && badge > 0 ? (
        <span
          className={`rounded-pf-pill px-1.5 font-[family-name:var(--font-tech-mono)] text-[11px] tabular-nums ${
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
          {button("sets", "Sets", sets.length)}
          {button("orders", "Orders", pending, true)}
          {button("leads", "Leads", leads.length)}
        </div>
        {/* A screen of its own rather than a third tab: it has its own window,
            its own day and its own refresh, none of which mean anything to a
            list of sets. */}
        <div className="flex items-center gap-2 pb-2">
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
        <Link
          href="/design/admin/collections/analytics"
          className="inline-flex h-9 items-center gap-2 rounded-pf-md border border-pf-border px-3.5 text-[13px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text"
        >
          <Icon name="TrendingUp" size={15} className="text-pf-primary-hi" />
          Analytics
        </Link>
        </div>
      </div>
      {tab === "sets" ? (
        <CollectionSetsAdmin initial={sets} missing={missing} />
      ) : tab === "orders" ? (
        <CollectionOrders orders={orders} onChange={setOrders} loadError={ordersError} />
      ) : (
        <CollectionLeads leads={leads} />
      )}
    </div>
  );
}
