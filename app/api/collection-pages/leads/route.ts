import { z } from "zod";
import { clientIp, rateLimited } from "@/lib/rateLimit";
import { isPublic } from "@/lib/collectionPages";
import { newId } from "@/lib/collectionPagesServer";
import { getRepo } from "@/lib/db";
import { countryOf } from "@/lib/geo";
import { normalizeDomain } from "@/lib/storeForm";
import { turnstileOk } from "@/lib/turnstile";

/* ==========================================================================
   POST /api/collection-pages/leads — the download form on a free set.

   The store and email are stored before the file is offered, so the lead is
   kept even if the download itself is never pressed. Only a visible, free set
   can be asked for; the set's name is read here, not trusted from the form.

   A SOFT GATE, AND IT SAYS SO. The file routes do not check for a lead — the
   URL of a free file is public, as it was before this form existed. What the
   form adds is who took it, which is the point; locking the file would need a
   signed link per lead and buys nothing a determined visitor cannot get from
   the preview's own network tab.

   The country is read from the request the same way `/api/events` reads it,
   and the address itself is not kept.

   WHAT KEEPS THE LIST CLEAN (an outside report, Dec 2026, called it open to
   lead injection). Nothing is sent to the address given, so the harm is a
   polluted list, and each step below bounds that:
     - only from this site's own page: a POST whose Origin is another site
       (or missing — every browser sends one on a POST) is refused, so no
       other page can fill the form from its visitors' browsers;
     - 10 an hour per address (IP), 5 a day per email and per store, and 300
       an hour in all, so a script with many addresses still cannot flood it;
     - the same store + email + set + page again within a day is answered
       ok but not stored twice.
     - a Cloudflare Turnstile token (lib/turnstile.ts), once
       TURNSTILE_SECRET_KEY is set: a script with many addresses and made-up
       emails cannot mint one, so the 300 is no longer its budget.
   Proof of owning the store (Shopify sign-in) would stop fake domains too,
   but would also stop the merchants the form is for; not done on purpose.
   ========================================================================== */

export const dynamic = "force-dynamic";

const schema = z.object({
  set: z.string().max(80),
  page: z.string().max(80).nullable().optional(),
  domain: z.string().trim().min(1, "Enter your store domain.").max(200),
  email: z.string().trim().max(200).email("That email does not look right."),
  visitorId: z.string().min(8).max(64).nullable().optional(),
  turnstile: z.string().max(4096).nullable().optional(),
});

/* A public form, so a person's pace is allowed and a loop is not: a few
   submissions an hour from one address, and a body no bigger than the form. */
const PER_HOUR = 10;
const PER_DAY_EACH = 5;
const ALL_PER_HOUR = 300;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The hosts this site answers on: the request's own, the proxy's, and PFD_PUBLIC_URL. */
function fromThisSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const ours = new Set<string>();
  for (const h of [request.headers.get("host"), request.headers.get("x-forwarded-host")])
    if (h) ours.add(h.split(",")[0].trim().toLowerCase());
  try {
    if (process.env.PFD_PUBLIC_URL) ours.add(new URL(process.env.PFD_PUBLIC_URL).host.toLowerCase());
  } catch {}
  ours.add("pagefly-design.pagefly.io");
  return ours.has(host);
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > 20_000)
    return Response.json({ ok: false, error: "That is too long." }, { status: 413 });
  if (!fromThisSite(request))
    return Response.json({ ok: false, error: "Please use the download form on the set's page." }, { status: 403 });
  if (rateLimited(`leads:${clientIp(request)}`, PER_HOUR, HOUR))
    return Response.json({ ok: false, error: "Too many submissions — try again later." }, { status: 429 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." },
      { status: 400 },
    );
  }
  const domain = normalizeDomain(parsed.data.domain);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) {
    return Response.json(
      { ok: false, error: "Enter your store domain, like your-store.myshopify.com." },
      { status: 400 },
    );
  }

  const repo = getRepo();
  const set = await repo.getCollectionSetBySlug(parsed.data.set);
  if (!set || !isPublic(set) || set.access !== "free") {
    return Response.json({ ok: false, error: "This set is not a free download." }, { status: 404 });
  }
  const page = parsed.data.page ? set.pages.find((p) => p.slug === parsed.data.page) : null;
  if (parsed.data.page && !page) {
    return Response.json({ ok: false, error: "That page is no longer in the set." }, { status: 404 });
  }

  if (!(await turnstileOk(parsed.data.turnstile, clientIp(request))))
    return Response.json(
      { ok: false, error: "We could not confirm you are not a bot — please try again." },
      { status: 403 },
    );

  const email = parsed.data.email.toLowerCase();
  /* the same person asking for the same file again: fine, already kept */
  if (rateLimited(`leads:same:${set.slug}:${page?.slug ?? ""}:${domain}:${email}`, 1, DAY)) return Response.json({ ok: true });
  if (
    rateLimited(`leads:email:${email}`, PER_DAY_EACH, DAY) ||
    rateLimited(`leads:domain:${domain}`, PER_DAY_EACH, DAY) ||
    rateLimited("leads:all", ALL_PER_HOUR, HOUR)
  )
    return Response.json({ ok: false, error: "Too many submissions — try again later." }, { status: 429 });

  await repo.createCollectionLead({
    id: newId(),
    setSlug: set.slug,
    setName: set.name,
    pageSlug: page?.slug ?? null,
    domain,
    email,
    visitorId: parsed.data.visitorId ?? null,
    country: await countryOf(request).catch(() => null),
    createdAt: new Date().toISOString(),
  });
  return Response.json({ ok: true });
}
