import "server-only";
import { sheetsWrite } from "@/lib/sheet";
import { db as upsellDb } from "@/lib/upsell/db";

/* ==========================================================================
   The Sale Team sheet — one row for every customer an upsell messages:

     A store domain · B the Crisp conversation · C email · D who sent it

   Only those four columns, appended under the last row of the "Sale Team"
   tab. Written when an upsell's FIRST message to a store goes out (the offer
   / introduction that opens the conversation; reminders and review requests
   in that same conversation add nothing), by Upsell Collection Pages, Upsell
   Build 2 pages, Upsell Responsive, Feedback New Feature and Radar Sold Out.

   The send never waits on the sheet and never fails because of it: each row
   is kept in sale_sheet_rows first and appended from there, so a row the
   Sheets API refused (not shared, quota, down) goes on the next try. The
   sheet must be shared with the service account (URSP_SHEET_SA_JSON) as
   Editor. SALE_SHEET_ID / SALE_SHEET_TAB change where it goes.
   ========================================================================== */

const SHEET_ID = () => process.env.SALE_SHEET_ID?.trim() || "1ufh-8bNtuolEwxbQVIfdeuq3M5KIr5iEoIQ33qWuQtI";
const SHEET_TAB = () => process.env.SALE_SHEET_TAB?.trim() || "Sale Team";
const SA = () => process.env.URSP_SHEET_SA_JSON?.trim() || process.env.GOOGLE_SA_JSON?.trim() || null;

export type SaleRow = { section: string; store_domain: string; ticket_link: string | null; email: string | null; sender: string | null };

const SCHEMA = `
create table if not exists sale_sheet_rows (
  id           bigserial primary key,
  section      text not null,
  store_domain text not null,
  ticket_link  text,
  email        text,
  sender       text,
  created_at   timestamptz not null default now(),
  appended_at  timestamptz,
  tries        int not null default 0,
  error        text
);
create index if not exists sale_sheet_rows_waiting on sale_sheet_rows (id) where appended_at is null;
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

/* a cell starting with = + - @ would be read as a formula (the values come from forms and Crisp) */
const cell = (v: string | null) => {
  const t = (v ?? "").trim();
  return /^[=+\-@]/.test(t) ? `'${t}` : t;
};

let flushing: Promise<void> | null = null;

/** Appends what is waiting, oldest first, in one call. Never throws. */
export function flushSaleSheet(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const sa = SA();
    if (!sa) return;
    const p = await db();
    const { rows } = await p.query<SaleRow & { id: string }>(
      "select id, section, store_domain, ticket_link, email, sender from sale_sheet_rows where appended_at is null and tries < 50 order by id limit 200",
    );
    if (!rows.length) return;
    const ids = rows.map((r) => r.id);
    try {
      const range = encodeURIComponent(`'${SHEET_TAB().replace(/'/g, "''")}'!A:D`);
      await sheetsWrite(SHEET_ID(), `/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, sa, {
        values: rows.map((r) => [cell(r.store_domain), cell(r.ticket_link), cell(r.email), cell(r.sender)]),
      });
      await p.query("update sale_sheet_rows set appended_at = now(), error = null where id = any($1::bigint[])", [ids]);
    } catch (err) {
      await p.query("update sale_sheet_rows set tries = tries + 1, error = $2 where id = any($1::bigint[])", [
        ids,
        (err instanceof Error ? err.message : String(err)).slice(0, 500),
      ]);
    }
  })()
    .catch((err) => console.error("[sale-sheet]", err))
    .finally(() => {
      flushing = null;
    });
  return flushing;
}

/** Keeps the row and tries to append it (and anything still waiting). Never throws. */
export async function logSaleRow(row: SaleRow): Promise<void> {
  try {
    await (await db()).query("insert into sale_sheet_rows (section, store_domain, ticket_link, email, sender) values ($1, $2, $3, $4, $5)", [
      row.section,
      row.store_domain,
      row.ticket_link,
      row.email,
      row.sender,
    ]);
  } catch (err) {
    console.error("[sale-sheet] keep", err);
    return;
  }
  void flushSaleSheet();
}
