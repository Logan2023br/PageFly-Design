import "server-only";
import { db as upsellDb } from "@/lib/upsell/db";
import { normalizeDomain } from "@/lib/storeForm";
import { globalStoppedDomains } from "@/lib/globalStop";

/* ==========================================================================
   Stop email — per upsell, the stores that are never sent that upsell again.

   A store on a section's list is not taken in by that section's job and is
   not sent any of its messages, the ones already approved and waiting
   included: those are skipped ("Stop email") when their turn comes. The
   other upsells still reach the store, unless it is on their list too.
   Taking a store off the list lets the section reach it again from then on;
   what was skipped meanwhile stays skipped.

   Upsell Collection Pages 2 sends from the sheet through n8n, not from here:
   its list is given to n8n with the rows (GET /api/ucp2/rows → stopped).

   One table for all of them, in the upsells' database.

   AND THE SHARED LIST ON TOP (lib/globalStop.ts): the Unsubscribe tab of the
   ticket sheet and the Crisp segment "stop-email" stop a store for EVERY
   section. stoppedSet and isStopped include it, so every check below applies
   it; the per-section list is only ever added to it, never the other way.
   ========================================================================== */

export const STOP_SECTIONS = ["ssu", "ucp2", "upsell", "ursp", "nff", "rso"] as const;
export type StopSection = (typeof STOP_SECTIONS)[number];
export const isStopSection = (v: unknown): v is StopSection => typeof v === "string" && (STOP_SECTIONS as readonly string[]).includes(v);

export const STOP_REASON = "Stop email — store nằm trong danh sách dừng gửi";

export type StopEntry = { section: StopSection; store_domain: string; note: string | null; added_by: string | null; added_at: string };

const SCHEMA = `
create table if not exists upsell_stoplist (
  section      text not null,
  store_domain text not null,
  note         text,
  added_by     text,
  added_at     timestamptz not null default now(),
  primary key (section, store_domain)
);
`;

let ensured: Promise<void> | null = null;

export async function db() {
  const p = await upsellDb();
  if (!ensured) {
    ensured = p.query(SCHEMA).then(
      () => undefined,
      (err) => {
        ensured = null;
        throw err;
      },
    );
  }
  await ensured;
  return p;
}

/** "Abc-Store" → "abc-store.myshopify.com"; a full domain or URL → its host. Null when it is not a domain. */
export function stopDomain(input: string): string | null {
  let d = normalizeDomain(input ?? "");
  if (d && !d.includes(".")) d = `${d}.myshopify.com`;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}

export async function listStopped(section: StopSection): Promise<StopEntry[]> {
  const { rows } = await (await db()).query<StopEntry>(
    "select section, store_domain, note, added_by, added_at::text from upsell_stoplist where section = $1 order by added_at desc",
    [section],
  );
  return rows;
}

/** The section's stopped domains, for a job that checks many stores. */
export async function stoppedSet(section: StopSection): Promise<Set<string>> {
  const { rows } = await (await db()).query<{ store_domain: string }>("select store_domain from upsell_stoplist where section = $1", [section]);
  return new Set([...rows.map((r) => r.store_domain), ...(await globalStoppedDomains())]);
}

export async function isStopped(section: StopSection, domain: string | null | undefined): Promise<boolean> {
  const d = domain ? stopDomain(domain) : null;
  if (!d) return false;
  if ((await globalStoppedDomains()).has(d)) return true;
  const { rows } = await (await db()).query("select 1 from upsell_stoplist where section = $1 and store_domain = $2", [section, d]);
  return rows.length > 0;
}

/** Adds every domain in `text` (one per line, or comma separated). Returns what was added and what was not a domain. */
export async function addStopped(section: StopSection, text: string, note: string | null, by: string | null): Promise<{ added: string[]; invalid: string[] }> {
  const parts = String(text ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const added: string[] = [];
  const invalid: string[] = [];
  const pool = await db();
  for (const p of parts.slice(0, 500)) {
    const d = stopDomain(p);
    if (!d) {
      invalid.push(p);
      continue;
    }
    await pool.query(
      `insert into upsell_stoplist (section, store_domain, note, added_by) values ($1, $2, $3, $4)
       on conflict (section, store_domain) do update set note = coalesce(excluded.note, upsell_stoplist.note)`,
      [section, d, note?.trim().slice(0, 300) || null, by],
    );
    added.push(d);
  }
  return { added: [...new Set(added)], invalid };
}

export async function removeStopped(section: StopSection, domain: string): Promise<void> {
  const d = stopDomain(domain);
  if (d) await (await db()).query("delete from upsell_stoplist where section = $1 and store_domain = $2", [section, d]);
}
