import { fail, json, readJson } from "@/lib/upsell/api";
import { hasUpsellDatabase } from "@/lib/upsell/db";
import { readAdminName, readAdminSection } from "@/lib/session";
import { addStopped, isStopSection, listStopped, removeStopped } from "@/lib/stoplist";
import { globalStopStatus } from "@/lib/globalStop";

/* /api/admin/stoplist?section=ursp — a section's Stop email list.
     GET                                   the list, and the shared list's state (`global`)
     POST {section, domains, note?}        add (one per line or comma separated)
     DELETE {section, domain}              take one off
   Each section's list needs that section's permission. */
export const dynamic = "force-dynamic";

async function guard(section: unknown) {
  if (!isStopSection(section)) return json({ ok: false, error: "Unknown section." }, 400);
  if (!(await readAdminSection(section))) return json({ ok: false, error: "Not signed in." }, 401);
  if (!hasUpsellDatabase()) return json({ ok: false, error: "No database." }, 503);
  return null;
}

export async function GET(req: Request) {
  const section = new URL(req.url).searchParams.get("section");
  const bad = await guard(section);
  if (bad) return bad;
  try {
    const global = await globalStopStatus().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }));
    return json({ ok: true, list: await listStopped(section as never), global });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  const body = (await readJson(req)) as { section?: unknown; domains?: unknown; note?: unknown };
  const bad = await guard(body.section);
  if (bad) return bad;
  try {
    const r = await addStopped(body.section as never, String(body.domains ?? ""), typeof body.note === "string" ? body.note : null, await readAdminName());
    return json({ ok: true, ...r, list: await listStopped(body.section as never) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request) {
  const body = (await readJson(req)) as { section?: unknown; domain?: unknown };
  const bad = await guard(body.section);
  if (bad) return bad;
  try {
    await removeStopped(body.section as never, String(body.domain ?? ""));
    return json({ ok: true, list: await listStopped(body.section as never) });
  } catch (err) {
    return fail(err);
  }
}
