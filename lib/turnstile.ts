import "server-only";

/* ==========================================================================
   Cloudflare Turnstile — "a browser, not a script" on a public form.

   The download form's limits (per IP, per email, per store, 300 an hour in
   all) bound one sender; a sender with many addresses and made-up emails is
   bounded only by the 300. A Turnstile token is what a script cannot mint,
   so with it the 300 is a ceiling real people never reach.

   OFF UNTIL THE SECRET IS SET. With no TURNSTILE_SECRET_KEY (set in
   .env.production.local on the VPS, never in the repo) every check passes,
   so the code can ship before the key and nothing breaks on the way.

   IF CLOUDFLARE CANNOT BE REACHED the check passes and says so in the log:
   the form's own limits still stand, and a Cloudflare outage should not stop
   every merchant from downloading. A token Cloudflare REJECTS fails.
   ========================================================================== */

const VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileOn(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

/** True when the token is good, or when Turnstile is off. */
export async function turnstileOk(token: string | null | undefined, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  if (!token) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (ip && ip !== "unknown") form.set("remoteip", ip);
  try {
    const res = await fetch(VERIFY, { method: "POST", body: form, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    const body = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!body.success) console.warn("[turnstile] rejected:", (body["error-codes"] ?? []).join(","));
    return body.success === true;
  } catch (err) {
    console.error("[turnstile] could not verify, letting it through:", err);
    return true;
  }
}
