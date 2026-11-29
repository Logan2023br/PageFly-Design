import { REVIEW_URL, recordReviewClick } from "@/lib/rso/core";

/* ==========================================================================
   GET /rv/{id} — the review link in a Radar Sold Out review request. Counts
   the click on that store, then on to PageFly's App Store review form. An
   unknown id still goes on: the customer never sees an error.
   ========================================================================== */
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  await recordReviewClick(id, req.headers.get("user-agent")).catch((err) => console.error("[rso] review click", err));
  return new Response(null, { status: 302, headers: { Location: REVIEW_URL, "Cache-Control": "no-store" } });
}
