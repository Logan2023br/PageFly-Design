import { vnTime } from "@/lib/ucp2/core";
import type { Segment } from "@/lib/ursp/types";

/* What the Upsell Responsive screen's parts share. */

export const HREF = "/design/admin/responsive";
/** "12-03 09:41", Vietnam time */
export const short = (t: string | null) => (t ? vnTime(t).slice(5, 16) : "");
export const SEG_TONE: Record<Segment, "primary" | "warn"> = { recap: "primary", active: "warn" };
/** The 1st of this month, Vietnam time — the backfill's default. */
export const firstOfMonth = () => `${new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7)}-01`;
/** A sample store for the message previews. */
export const SAMPLE_STORE = { store_name: "Sun Coast Elements", store_domain: "x.myshopify.com" };
