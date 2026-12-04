"use client";

import { MotionConfig, motion } from "framer-motion";
import Image from "next/image";
import Link from "next/link";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ADMIN_GROUPS, ADMIN_SECTIONS, type AdminSection } from "@/lib/adminSections";
import { Icon } from "../ui";
import { useAdminAccess } from "./AdminAccess";
import { AdminNotifier, NotificationBell } from "./AdminNotifier";
import { PageTranslator } from "./PageTranslator";

/* ==========================================================================
   Admin chrome: left sidebar, content on the right.

   Same tokens, glow and type scale as the merchant app — an operator moving
   between the two should not feel like they changed products.
   ========================================================================== */

export type { AdminSection };

/* What waits on each section, on its menu item — one rule for all (see
   /api/admin/badges): amber for work waiting, red while anything failed.
   Read in the browser rather than by every admin page's server component, so
   the badges add no query to screens that have nothing to do with them. A
   failure just shows no badge. */
function useBadges(on: boolean): Partial<Record<AdminSection, { n: number; failed: number }>> {
  const [b, setB] = useState<Partial<Record<AdminSection, { n: number; failed: number }>>>({});
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () =>
      fetch("/api/admin/badges")
        .then((r) => (r.ok ? r.json() : null))
        .then((x: { badges?: Partial<Record<AdminSection, { n: number; failed: number }>> } | null) => {
          if (live && x?.badges) setB(x.badges);
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [on]);
  return b;
}

export function AdminShell({
  current,
  title,
  subtitle,
  actions,
  children,
}: {
  current: AdminSection;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  /* Only the sections this sign-in has; the server refuses the rest anyway. */
  const access = useAdminAccess();
  const nav = ADMIN_SECTIONS.filter((item) => access.sections.includes(item.id));
  const badges = useBadges(access.sections.length > 0);
  return (
    <MotionConfig reducedMotion="user">
      <div
        translate="no"
        className="notranslate pfd-root relative min-h-screen overflow-x-clip"
      >
        <div aria-hidden className="pfd-glow absolute inset-x-0 top-0 h-[520px]" />
        <div aria-hidden className="pfd-grid absolute inset-x-0 top-0 h-[520px]" />

        <div className="relative mx-auto flex w-full max-w-[1600px] flex-col gap-0 px-4 pb-10 pt-4 sm:px-6 sm:pt-6 lg:flex-row lg:gap-6">
          <aside className="lg:w-[212px] lg:shrink-0">
            <div className="flex items-center gap-2 pb-4">
              {/* The real app icon, served from `public/` rather than hot-linked
                  from Shopify's CDN: one fewer third party in the render path,
                  and the mark still appears with the network blocked. It brings
                  its own blue field, so the primary background and white glyph
                  this replaced would only have stacked underneath it. */}
              <Image
                src="/pagefly-icon.png"
                alt=""
                width={28}
                height={28}
                className="size-7 rounded-pf-sm"
                priority
              />
              <span className="font-display text-[15px] font-semibold tracking-[-0.02em] text-pf-text">
                PageFly <span className="text-pf-muted">Admin</span>
              </span>
            </div>

            {/* Horizontal on small screens: a fixed left rail costs a third of a
                phone's width and this table is already wide. */}
            <nav
              aria-label="Admin sections"
              className="flex gap-1 overflow-x-auto border-b border-pf-border pb-3 lg:flex-col lg:border-b-0 lg:pb-2"
            >
              {nav.map((item, i) => {
                const active = item.id === current;
                const badge = badges[item.id];
                /* a group's name above its first item — on the wide sidebar only; the phone's row has no room */
                const head = item.group !== nav[i - 1]?.group ? ADMIN_GROUPS[item.group] : null;
                return (
                  <Fragment key={item.id}>
                    {head && (
                      <span className={`hidden px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-pf-faint lg:block ${i > 0 ? "pt-4" : ""}`}>{head}</span>
                    )}
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-pf-md px-3 py-2 text-[13px] font-semibold transition-colors lg:w-max lg:min-w-full ${
                        active ? "text-pf-text" : "text-pf-muted hover:text-pf-text"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="pfd-admin-nav"
                          className="absolute inset-0 rounded-pf-md border border-pf-primary-hi/40 bg-pf-primary/14"
                          transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2 whitespace-nowrap">
                        <Icon name={item.icon} size={15} />
                        {item.label}
                        {badge && badge.n > 0 && (
                          <span
                            title={badge.failed > 0 ? `${badge.failed} tin gửi lỗi` : undefined}
                            className={`rounded-pf-pill px-1.5 font-mono text-[11px] tabular-nums ${badge.failed > 0 ? "bg-pf-danger text-white" : "bg-pf-warn/25 text-pf-warn"}`}
                          >
                            {badge.n}
                          </span>
                        )}
                      </span>
                    </Link>
                  </Fragment>
                );
              })}

              <div className="ml-auto lg:ml-0 lg:mt-2">
                <AdminNotifier />
              </div>

              <form
                action="/api/auth/admin"
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetch("/api/auth/admin", { method: "DELETE" }).then(() =>
                    window.location.assign("/design/admin"),
                  );
                }}
                className="lg:ml-0"
              >
                <button
                  type="submit"
                  className="flex items-center gap-2 rounded-pf-md px-3 py-2 text-[13px] font-semibold text-pf-faint transition-colors hover:text-pf-text"
                >
                  <Icon name="LogOut" size={15} />
                  Sign out
                  {access.username && (
                    <span className="font-normal text-pf-faint">· {access.username}</span>
                  )}
                </button>
              </form>
            </nav>
          </aside>

          <main className="min-w-0 flex-1 pt-4 lg:pt-0">
            {/* The bell stays in the top right corner of the window on every
                admin screen, scrolled or not; its list opens down and to the
                left from there. The header keeps clear of it (pr-14). */}
            <div className="fixed right-4 top-4 z-40 flex items-center gap-2">
              <PageTranslator />
              <NotificationBell />
            </div>
            <header className="flex flex-wrap items-end justify-between gap-3 border-b border-pf-border pb-3.5 pr-36">
              <div className="grid gap-1">
                <h1 className="font-display text-[22px] font-bold tracking-[-0.025em] text-pf-text sm:text-[26px]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-[12.5px] text-pf-muted">{subtitle}</p>
                )}
              </div>
              {actions && <div className="flex items-center gap-3">{actions}</div>}
            </header>

            <div className="pt-5">{children}</div>
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}
