import { importBuiltInSets } from "@/lib/collectionPagesServer";
import { upsellOrigin } from "@/lib/upsell/common";
import { guard } from "../shared";

/* POST /api/admin/collection-pages/seed — copy in the built-in sets that are
   not in the table yet. See `importBuiltInSets`. */

export const dynamic = "force-dynamic";

export async function POST() {
  const denied = await guard();
  if (denied) return denied;
  /* the configured origin, never the request's Host: a forged Host must not
     choose where the server fetches from */
  const added = await importBuiltInSets(upsellOrigin());
  return Response.json({ ok: true, added });
}
