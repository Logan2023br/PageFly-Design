import { REVIEW_URL, recordReviewClick } from "@/lib/rso/core";

/* ==========================================================================
   GET /rv/{id} — the review link in a Radar Sold Out review request. Counts
   the click on that store, then on to PageFly's App Store review form — or Trustpilot, for a store
   that had already reviewed the app. An
   unknown id still goes on: the customer never sees an error.
   ========================================================================== */
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const to = await recordReviewClick(id, req.headers.get("user-agent")).catch((err) => {
    console.error("[rso] review click", err);
    return REVIEW_URL;
  });
  return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store" } });
}
