import "server-only";

import { db, hasUpsellDatabase } from "@/lib/upsell/db";

/* ==========================================================================
   SIGNED OUT MEANS SIGNED OUT.

   The admin cookie is stateless, so deleting it in the browser leaves a copy
   (stolen, or in another tab's devtools) valid for its twelve hours. Each
   sign-in now carries a random `sid`; signing out writes it here, and a
   cookie whose sid is here is refused. Rows outlive the cookie by nothing:
   they are dropped once the cookie would have expired anyway.

   Memory first (one Node process), the database so a restart forgets nothing.
   ========================================================================== */

const memory = new Map<string, number>();
let ensured: Promise<void> | null = null;

async function pool() {
  const p = await db();
  if (!ensured) {
    ensured = p
      .query("create table if not exists admin_revoked (sid text primary key, until timestamptz not null)")
      .then(() => undefined, (err) => {
        ensured = null;
        throw err;
      });
  }
  await ensured;
  return p;
}

export async function revokeAdminSid(sid: string, until: number): Promise<void> {
  memory.set(sid, until);
  if (!hasUpsellDatabase()) return;
  const p = await pool();
  await p.query("insert into admin_revoked (sid, until) values ($1, $2) on conflict (sid) do nothing", [sid, new Date(until).toISOString()]);
  await p.query("delete from admin_revoked where until < now()").catch(() => undefined);
}

export async function isAdminSidRevoked(sid: string): Promise<boolean> {
  const m = memory.get(sid);
  if (m !== undefined) {
    if (m > Date.now()) return true;
    memory.delete(sid);
  }
  if (!hasUpsellDatabase()) return false;
  try {
    const { rows } = await (await pool()).query<{ until: Date }>("select until from admin_revoked where sid = $1 and until > now()", [sid]);
    if (rows[0]) memory.set(sid, new Date(rows[0].until).getTime());
    return rows.length > 0;
  } catch {
    return false;
  }
}
