import { missingBuiltIns, refreshBuiltInPages } from "@/lib/collectionPagesServer";
import { getRepo } from "@/lib/db";
import { guard } from "../shared";

/* GET /api/admin/collection-pages/sm2?view=main|set|referrals[&id=]
   What the server pages of /design/admin/collections read, in one answer, for
   Shift Manager (SM2), which shows the same screens and has no database of its
   own yet. Same guard as every collection-pages route (cookie or X-SM2-Key). */

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guard();
  if (denied) return denied;
  const url = new URL(request.url);
  const view = url.searchParams.get("view") ?? "main";
  const repo = getRepo();

  if (view === "set") {
    const id = url.searchParams.get("id") ?? "";
    await refreshBuiltInPages();
    const set = await repo.getCollectionSet(id).catch(() => null);
    if (!set) return Response.json({ ok: false, error: "Set not found." }, { status: 404 });
    return Response.json({ ok: true, set });
  }

  if (view === "referrals") {
    const [members, referrals] = await Promise.all([
      repo.listReferralMembers().catch(() => []),
      repo.listReferrals().catch(() => []),
    ]);
    return Response.json({ ok: true, members, referrals });
  }

  const [sets, read, leads, referrals] = await Promise.all([
    repo.listCollectionSets().catch(() => []),
    repo.listCollectionOrders().then(
      (orders) => ({ orders, error: null as string | null }),
      (err: unknown) => {
        console.error("[collection-pages] orders", err);
        return { orders: [], error: "The orders could not be read — reload to try again." };
      },
    ),
    repo.listCollectionLeads(5000).catch(() => []),
    repo.listReferrals().catch(() => []),
  ]);
  return Response.json({
    ok: true,
    sets,
    missing: missingBuiltIns(sets),
    orders: read.orders,
    ordersError: read.error,
    leads,
    referralsToCheck: referrals.filter((r) => r.status === "pending").length,
  });
}
