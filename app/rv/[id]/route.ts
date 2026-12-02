import { REVIEW_URL, recordReviewClick } from "@/lib/rso/core";
import { clientIp, rateLimited } from "@/lib/rateLimit";

/* ==========================================================================
   GET /rv/{id} — the review link in a Radar Sold Out review request. Counts
   the click on that store, then on to PageFly's App Store review form — or Trustpilot, for a store
   that had already reviewed the app. An
   unknown id still goes on: the customer never sees an error.
   ========================================================================== */
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  /* counted once per visitor and store a day; a visitor walking many links stops counting */
  const ip = clientIp(req);
  const count = !rateLimited(`rv|${ip}`, 20, 10 * 60_000) && !rateLimited(`rv|${ip}|${id}`, 1, 24 * 3_600_000);
  const to = await recordReviewClick(id, req.headers.get("user-agent"), count).catch((err) => {
    console.error("[rso] review click", err);
    return REVIEW_URL;
  });
  return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store" } });
}
