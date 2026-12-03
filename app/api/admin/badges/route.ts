import { fail, json } from "@/lib/upsell/api";
import { hasUpsellDatabase } from "@/lib/upsell/db";
import { readAdmin } from "@/lib/session";
import type { AdminSection } from "@/lib/adminSections";

/* GET /api/admin/badges — the number on each sidebar item, one rule for all:
   work waiting for someone (amber), and what failed (red when > 0). Only the
   sections this sign-in has; one that fails to count is left out, so a
   broken section never hides the others' numbers.

     ssu     drafts to approve + replies to read
     upsell  pages to review + messages to review + failed sends
     ursp    messages to approve + customers who said yes, not taken up yet
     rso     Cần làm
     nff     waiting to be approved or sent */
export const dynamic = "force-dynamic";

type Badge = { n: number; failed: number };

const COUNTERS: Partial<Record<AdminSection, () => Promise<Badge>>> = {
  ssu: async () => {
    const c = await (await import("@/lib/storeSetUpsell/queries")).ssuCounts();
    return { n: (c.pending ?? 0) + (c.needs_check ?? 0), failed: 0 };
  },
  upsell: async () => {
    const c = await (await import("@/lib/upsell/review")).pendingCounts();
    return { n: Number(c.pages) + Number(c.messages) + Number(c.failed), failed: Number(c.failed) };
  },
  ursp: async () => {
    const c = await (await import("@/lib/ursp/queries")).tabCounts();
    return { n: (c.pending ?? 0) + (c.agreed ?? 0) + (c.failed_any ?? 0), failed: c.failed_any ?? 0 };
  },
  rso: async () => {
    const c = await (await import("@/lib/rso/queries")).tabCounts();
    return { n: c.todo ?? 0, failed: 0 };
  },
  nff: async () => {
    const c = await (await import("@/lib/nff/queries")).tabCounts();
    return { n: c.pending ?? 0, failed: 0 };
  },
};

export async function GET() {
  const admin = await readAdmin();
  if (!admin) return json({ ok: false, error: "Not signed in." }, 401);
  if (!hasUpsellDatabase()) return json({ ok: true, badges: {} });
  try {
    const mine = (Object.keys(COUNTERS) as AdminSection[]).filter((s) => admin.sections.includes(s));
    const got = await Promise.all(mine.map((s) => COUNTERS[s]!().then((b) => [s, b] as const).catch(() => null)));
    return json({ ok: true, badges: Object.fromEntries(got.filter((x) => x !== null)) });
  } catch (err) {
    return fail(err);
  }
}
