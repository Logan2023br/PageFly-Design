import { fail, json } from "@/lib/upsell/api";
import { readAdmin } from "@/lib/session";
import { lastBackup, runSheetsBackup, WORKFLOWS } from "@/lib/sheetsBackup";

/* /api/admin/sheets-backup — the upsells' tables copied to Google Sheets
   (lib/sheetsBackup.ts). Owner only.
     GET    the sheets, and the last run's result
     POST   run it now (waits for it: a few minutes) */
export const dynamic = "force-dynamic";
export const maxDuration = 800;

async function owner() {
  const a = await readAdmin();
  return a !== null && a.accountId === null;
}

const sheets = () => WORKFLOWS.map((w) => ({ key: w.key, label: w.label, url: w.sheetId ? `https://docs.google.com/spreadsheets/d/${w.sheetId}/edit` : null, tables: w.tables.map((x) => x.tab) }));

export async function GET() {
  if (!(await owner())) return json({ ok: false, error: "Owner only." }, 401);
  return json({ ok: true, sheets: sheets(), ...lastBackup() });
}

export async function POST() {
  if (!(await owner())) return json({ ok: false, error: "Owner only." }, 401);
  try {
    return json({ ok: true, sheets: sheets(), results: await runSheetsBackup() });
  } catch (err) {
    return fail(err);
  }
}
