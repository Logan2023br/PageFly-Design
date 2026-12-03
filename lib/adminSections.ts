/* ==========================================================================
   The parts of admin an account can be given, in sidebar order.

   One permission per sidebar section: an account that has "collections" can
   open Collection pages and everything under it, its API included, and sees
   nothing else in the sidebar. "accounts" is the screen that creates accounts
   and hands these out, so it is a permission like the others — give it only
   to someone who may give out everything.

   The sign-in from ADMIN_USERNAME / ADMIN_PASSWORD is the owner: it always has
   every section, and is not an account that can be edited or deleted here.

   No server-only import: the sidebar and the accounts screen read it too.
   The sidebar is built from this list — label, link, icon and group live
   here only.
   ========================================================================== */

import type { IconName } from "./icons";

export const ADMIN_GROUPS = {
  product: "Sản phẩm",
  care: "Upsell & chăm sóc khách",
  system: "Hệ thống",
} as const;
export type AdminGroup = keyof typeof ADMIN_GROUPS;

/* Upsell & chăm sóc khách, in the order a store meets them: after it chose a
   store set (Upsell Collection Pages, and the sheet-driven 2), when it is new
   (Build 2 pages), when it talked to support or is active (Responsive), once
   Responsive handled it (Feedback New Feature), and whenever a page sells
   out (Radar Sold Out). */
export const ADMIN_SECTIONS = [
  { id: "stats", label: "Thống kê", href: "/design/admin", icon: "ChartColumn", group: "product" },
  { id: "users", label: "Users", href: "/design/admin/users", icon: "Users", group: "product" },
  { id: "analytics", label: "Analytics", href: "/design/admin/analytics", icon: "TrendingUp", group: "product" },
  { id: "training", label: "Training Design", href: "/design/admin/training", icon: "Images", group: "product" },
  { id: "collections", label: "Collection pages", href: "/design/admin/collections", icon: "LayoutGrid", group: "product" },
  { id: "ssu", label: "Upsell Collection Pages", href: "/design/admin/collections/upsell", icon: "Megaphone", group: "care" },
  { id: "ucp2", label: "Upsell Collection Pages 2", href: "/design/admin/collections/upsell2", icon: "Layers", group: "care" },
  { id: "upsell", label: "Upsell Build 2 pages", href: "/design/admin/upsell", icon: "Rocket", group: "care" },
  { id: "ursp", label: "Upsell Responsive", href: "/design/admin/responsive", icon: "Smartphone", group: "care" },
  { id: "nff", label: "Feedback New Feature", href: "/design/admin/new-feature", icon: "Sparkles", group: "care" },
  { id: "rso", label: "Radar Sold Out", href: "/design/admin/radar-sold-out", icon: "PackageSearch", group: "care" },
  { id: "accounts", label: "Tài khoản", href: "/design/admin/accounts", icon: "ShieldCheck", group: "system" },
] as const satisfies readonly { id: string; label: string; href: string; icon: IconName; group: AdminGroup }[];

export type AdminSection = (typeof ADMIN_SECTIONS)[number]["id"];

export const ALL_ADMIN_SECTIONS: AdminSection[] = ADMIN_SECTIONS.map((s) => s.id);

export function isAdminSection(v: unknown): v is AdminSection {
  return typeof v === "string" && (ALL_ADMIN_SECTIONS as string[]).includes(v);
}
