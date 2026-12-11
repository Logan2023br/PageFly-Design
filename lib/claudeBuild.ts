import "server-only";

import { Pool, type PoolClient } from "pg";
import { databaseUrl } from "@/lib/db";

/* ==========================================================================
   Claude Build — collection page sets built by a Claude routine, on demand.

   THE ADMIN ASKS, THE ROUTINE BUILDS, THIS RECORDS.
     1. "Start build" queues N jobs (one job = one set of pages) and fires the
        routine (see fireTrigger) so it starts at once instead of at its next
        scheduled run.
     2. The routine claims a job, reports each step as it goes (which the
        panel shows as a progress line), creates the set, uploads every
        page's .html and .pagefly into PageFly Design's own tables — the same
        place every imported set lives — and finishes it.
     3. The panel polls the jobs: building, waiting, built, failed, cancelled.

   The build criteria (what to build, how the pages should look) are one text
   the admin writes on the panel; the routine reads them with each job.

   POSTGRES ONLY, its own small pool, like Claude Review and Upsell.
   ========================================================================== */

import { type TriggerAccountView, BUILD_STEPS, isBuildStep, type BuildJob, type BuildJobStatus, type BuildStepKey, type BuildTrigger, type LoganPage, type BuildResume } from "./claudeBuildShared";

export { BUILD_STEPS, isBuildStep };
export type { BuildJob, BuildJobStatus, BuildStepKey, BuildTrigger, LoganPage };

export class ClaudeBuildFailure extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** A running job silent this long has died (the routine was cut off). */
export const STALE_MINUTES = 30;

let pool: Pool | null = null;
let ensured: Promise<unknown> | null = null;

function db(): Pool {
  const url = databaseUrl();
  if (!url) throw new ClaudeBuildFailure("Claude Build needs Postgres — set DATABASE_URL.", 503);
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 10_000,
    });
  }
  ensured ??= pool
    .query(
      `create table if not exists claude_build_jobs (
         id               text primary key,
         note             text,
         status           text not null default 'queued',
         step             text,
         detail           text,
         progress         int not null default 0,
         log              jsonb not null default '[]',
         set_id           text,
         set_slug         text,
         set_name         text,
         pages            int not null default 0,
         error            text,
         cancel_requested boolean not null default false,
         requested_by     text,
         created_at       timestamptz not null default now(),
         started_at       timestamptz,
         finished_at      timestamptz,
         heartbeat_at     timestamptz
       );
       create index if not exists claude_build_jobs_status on claude_build_jobs (status, created_at);
       alter table claude_build_jobs add column if not exists logan_pages jsonb not null default '[]';
       alter table claude_build_jobs add column if not exists resume jsonb;
       create table if not exists claude_build_settings (
         key        text primary key,
         value      text,
         updated_at timestamptz not null default now()
       );`,
    )
    .catch((err) => {
      ensured = null;
      throw err;
    });
  return pool;
}

async function ready(): Promise<Pool> {
  const p = db();
  await ensured;
  return p;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

function toJob(r: Record<string, unknown>): BuildJob {
  return {
    id: String(r.id),
    note: (r.note as string) ?? null,
    status: r.status as BuildJobStatus,
    step: isBuildStep(r.step) ? r.step : null,
    detail: (r.detail as string) ?? null,
    progress: Number(r.progress ?? 0),
    log: Array.isArray(r.log) ? (r.log as BuildJob["log"]) : [],
    setId: (r.set_id as string) ?? null,
    setSlug: (r.set_slug as string) ?? null,
    setName: (r.set_name as string) ?? null,
    pages: Number(r.pages ?? 0),
    loganPages: Array.isArray(r.logan_pages) ? (r.logan_pages as LoganPage[]) : [],
    resume: r.resume && typeof r.resume === "object" ? (r.resume as BuildResume) : null,
    error: (r.error as string) ?? null,
    cancelRequested: Boolean(r.cancel_requested),
    requestedBy: (r.requested_by as string) ?? null,
    createdAt: iso(r.created_at)!,
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    heartbeatAt: iso(r.heartbeat_at),
  };
}

const newJobId = () => `cb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/* ---- reads ----------------------------------------------------------------- */

/** Every job, newest first, with a running job that went silent marked failed. */
export async function listJobs(limit = 300): Promise<BuildJob[]> {
  const p = await ready();
  await p.query(
    `update claude_build_jobs
        set status = 'failed', finished_at = now(),
            error = coalesce(error, 'The routine stopped reporting (no update for ' || $1 || ' minutes).')
      where status = 'running' and coalesce(heartbeat_at, started_at) < now() - make_interval(mins => $1)`,
    [STALE_MINUTES],
  );
  const { rows } = await p.query(`select * from claude_build_jobs order by created_at desc limit $1`, [limit]);
  return rows.map(toJob);
}

type SettingKey = "criteria" | "trigger" | "trigger_token" | "trigger_accounts" | "trigger_active";

export async function readSetting(key: "criteria" | "trigger"): Promise<string | null> {
  return rawSetting(key);
}

async function rawSetting(key: SettingKey): Promise<string | null> {
  const p = await ready();
  const { rows } = await p.query<{ value: string | null }>("select value from claude_build_settings where key = $1", [key]);
  return rows[0]?.value ?? null;
}

async function writeSetting(key: SettingKey, value: string): Promise<void> {
  const p = await ready();
  await p.query(
    `insert into claude_build_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, value],
  );
}

export async function readTrigger(): Promise<BuildTrigger> {
  const raw = await readSetting("trigger");
  const t = raw ? (JSON.parse(raw) as { at?: string; result?: string; session?: string | null }) : {};
  /* Only a claude.ai session link is shown as a link. */
  const session = t.session && /^https:\/\/claude\.ai\//.test(t.session) ? t.session : null;
  const { token, from } = await mainToken();
  const extra = await extraAccounts();
  const active = await activeAccount();
  const accounts: TriggerAccountView[] = [
    { id: MAIN, name: "Tài khoản chính", active: active.id === MAIN, ready: Boolean(token), tokenEnd: token ? token.slice(-4) : null, routine: routineId(MAIN_URL()) },
    ...extra.map((a) => ({ id: a.id, name: a.name, active: active.id === a.id, ready: true, tokenEnd: a.token.slice(-4), routine: routineId(a.url) })),
  ];
  return {
    configured: Boolean(active.url && active.token),
    lastFiredAt: t.at ?? null,
    lastResult: t.result ?? null,
    session,
    tokenFrom: from,
    tokenEnd: token ? token.slice(-4) : null,
    accounts,
  };
}

/* ---- the admin --------------------------------------------------------------- */

export async function saveCriteria(text: string): Promise<void> {
  await writeSetting("criteria", text.slice(0, 50_000));
}

/* A trigger token pasted in the panel, for while CLAUDE_BUILD_TRIGGER_TOKEN is
   not on the VPS yet (the env wins once it is). Kept in the database, never
   sent back to a browser — the panel only ever sees its last 4 characters.
   "" clears it. */
export const TRIGGER_TOKEN_RE = /^sk-ant-oat01-[A-Za-z0-9_-]{20,300}$/;

export async function saveTriggerToken(token: string): Promise<void> {
  const t = token.trim();
  if (t && !TRIGGER_TOKEN_RE.test(t)) throw new ClaudeBuildFailure("Token phải có dạng sk-ant-oat01-…");
  if (t) await writeSetting("trigger_token", t);
  else {
    const p = await ready();
    await p.query("delete from claude_build_settings where key = 'trigger_token'");
  }
}

/** Queues `count` sets to build and fires the routine. */
export async function startBuild(count: number, note: string | null, who: string | null): Promise<BuildJob[]> {
  const n = Math.max(1, Math.min(20, Math.round(count)));
  const p = await ready();
  const made: BuildJob[] = [];
  for (let i = 0; i < n; i++) {
    const { rows } = await p.query(
      `insert into claude_build_jobs (id, note, requested_by) values ($1, $2, $3) returning *`,
      [newJobId(), note?.trim().slice(0, 20000) || null, who],
    );
    made.push(toJob(rows[0]));
  }
  await fireTrigger("start");
  return made;
}

/** A waiting job is cancelled at once; a running one is asked to stop at its next step. */
export async function cancelJob(id: string): Promise<void> {
  const p = await ready();
  const { rowCount } = await p.query(
    `update claude_build_jobs set status = 'cancelled', finished_at = now() where id = $1 and status = 'queued'`,
    [id],
  );
  if (rowCount) return;
  /* A set waiting for its export is not being worked on: cancelled at once. */
  const { rowCount: waiting } = await p.query(
    `update claude_build_jobs set status = 'cancelled', finished_at = now() where id = $1 and status = 'export'`,
    [id],
  );
  if (!waiting) await p.query(`update claude_build_jobs set cancel_requested = true where id = $1 and status = 'running'`, [id]);
}

/**
 * A failed or cancelled job goes back to the queue, and the routine is fired.
 *
 *   "resume"  Tiếp tục — the set, its uploaded files and the log are kept;
 *             `resume` says where the last run stopped, and the routine
 *             picks up at that step instead of starting over.
 *   "fresh"   Build lại từ đầu — a new build of the same note: new concept,
 *             new set. The old set stays in the library as it was.
 */
export async function retryJob(id: string, mode: "resume" | "fresh" = "fresh"): Promise<void> {
  const p = await ready();
  const at = new Date().toISOString();
  const { rowCount } =
    mode === "resume"
      ? await p.query(
          `update claude_build_jobs
              set status = 'queued',
                  resume = jsonb_build_object('fromStep', step, 'detail', detail, 'error', error, 'at', $2::text),
                  log = (log || jsonb_build_array(jsonb_build_object('at', $2::text, 'step', coalesce(step, 'claimed'), 'detail', 'Tiếp tục từ bước này'))),
                  error = null, cancel_requested = false, finished_at = null, heartbeat_at = null
            where id = $1 and status in ('failed', 'cancelled')`,
          [id, at],
        )
      : await p.query(
          `update claude_build_jobs
              set status = 'queued', step = null, detail = null, progress = 0, log = '[]', error = null, resume = null,
                  set_id = null, set_slug = null, set_name = null, pages = 0, logan_pages = '[]',
                  cancel_requested = false, started_at = null, finished_at = null, heartbeat_at = null
            where id = $1 and status in ('failed', 'cancelled')`,
          [id],
        );
  if (!rowCount) throw new ClaudeBuildFailure("Only a failed or cancelled build can be tried again.", 409);
  await fireTrigger("retry");
}

/* ---- the routine ------------------------------------------------------------- */

async function inTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await (await ready()).connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (err) {
    await c.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** The next waiting job, now running — or null when there is nothing to build. */
export async function claimJob(): Promise<BuildJob | null> {
  return inTx(async (c) => {
    const { rows } = await c.query(
      `select * from claude_build_jobs where status = 'queued' order by created_at limit 1 for update skip locked`,
    );
    if (!rows[0]) return null;
    const now = new Date().toISOString();
    const prev = toJob(rows[0]);
    /* Tiếp tục: the earlier log stays, so the panel shows the whole build */
    const log = prev.resume
      ? [...prev.log, { at: now, step: "claimed", detail: `tiếp tục từ bước ${prev.resume.fromStep ?? "đầu"}` }].slice(-200)
      : [{ at: now, step: "claimed", detail: null }];
    const { rows: out } = await c.query(
      `update claude_build_jobs
          set status = 'running', step = 'claimed', progress = case when resume is null then 2 else greatest(progress, 2) end,
              started_at = now(), heartbeat_at = now(), log = $2
        where id = $1 returning *`,
      [rows[0].id, JSON.stringify(log)],
    );
    return toJob(out[0]);
  });
}

/** A build running alongside — what it is making, so a parallel session makes something else. */
export type PeerBuild = {
  id: string;
  note: string | null;
  startedAt: string | null;
  setName: string | null;
  idea: string | null;
  style: string | null;
  /** the Home page's section sequence, once its HTML is built ("layout: … → …") */
  layout: string | null;
};

/**
 * The other builds running now (alive in the last 30 minutes), with the
 * concept each has reported so far: its latest `idea` detail (market,
 * industry) and `style` detail (store, palette, fonts, hero, signature
 * motion). A set appears in `existing` only once its HTML is up — an hour in
 * — so without this two parallel sessions could pick the same look.
 */
export async function peerBuilds(exceptId: string | null): Promise<PeerBuild[]> {
  const p = await ready();
  const { rows } = await p.query(
    `select * from claude_build_jobs
      where status = 'running' and coalesce(heartbeat_at, started_at) > now() - interval '30 minutes' and id <> coalesce($1, '')
      order by started_at`,
    [exceptId],
  );
  return rows.map((r) => {
    const job = toJob(r);
    const last = (step: string) => [...job.log].reverse().find((e) => e.step === step && e.detail)?.detail ?? null;
    const layout = [...job.log].reverse().find((e) => e.detail?.startsWith("layout:"))?.detail ?? null;
    return { id: job.id, note: job.note, startedAt: job.startedAt, setName: job.setName, idea: last("idea"), style: last("style"), layout };
  });
}

async function running(c: PoolClient, id: string): Promise<BuildJob> {
  const { rows } = await c.query(`select * from claude_build_jobs where id = $1 for update`, [id]);
  if (!rows[0]) throw new ClaudeBuildFailure("No such build.", 404);
  const job = toJob(rows[0]);
  if (job.status !== "running") throw new ClaudeBuildFailure(`This build is ${job.status}, not running.`, 409);
  return job;
}

/** A step reported. Answers whether the admin asked to cancel — the routine stops if so. */
export async function reportStep(id: string, step: BuildStepKey, detail: string | null, progress: number | null): Promise<{ cancel: boolean }> {
  return inTx(async (c) => {
    const job = await running(c, id);
    const at = new Date().toISOString();
    const log = [...job.log, { at, step, detail: detail?.slice(0, 300) ?? null }].slice(-200);
    const place = BUILD_STEPS.findIndex((s) => s.key === step);
    const pct =
      progress !== null && Number.isFinite(progress)
        ? Math.max(0, Math.min(99, Math.round(progress)))
        : Math.round(((place + 0.5) / BUILD_STEPS.length) * 100);
    await c.query(
      `update claude_build_jobs set step = $2, detail = $3, progress = greatest(progress, $4), log = $5, heartbeat_at = now() where id = $1`,
      [id, step, detail?.slice(0, 300) ?? null, pct, JSON.stringify(log)],
    );
    if (job.cancelRequested) {
      await c.query(`update claude_build_jobs set status = 'cancelled', finished_at = now() where id = $1`, [id]);
      return { cancel: true };
    }
    return { cancel: false };
  });
}

/** The set the job is building, once the routine has created it. */
export async function attachSet(id: string, set: { id: string; slug: string; name: string }): Promise<void> {
  await inTx(async (c) => {
    await running(c, id);
    await c.query(`update claude_build_jobs set set_id = $2, set_slug = $3, set_name = $4, heartbeat_at = now() where id = $1`, [
      id,
      set.id,
      set.slug,
      set.name,
    ]);
  });
}

export async function jobOf(id: string): Promise<BuildJob | null> {
  const p = await ready();
  const { rows } = await p.query(`select * from claude_build_jobs where id = $1`, [id]);
  return rows[0] ? toJob(rows[0]) : null;
}

export async function finishJob(id: string, pages: number): Promise<void> {
  await inTx(async (c) => {
    const job = await running(c, id);
    if (!job.setId) throw new ClaudeBuildFailure("Create the set (action \"set\") before finishing.", 409);
    await c.query(
      `update claude_build_jobs set status = 'done', progress = 100, pages = $2, finished_at = now(), heartbeat_at = now() where id = $1`,
      [id, pages],
    );
  });
}

/**
 * The routine built every page in the Logan store: the job waits for the
 * admin's export (status "export") and the routine moves on to the next one.
 */
export async function markBuilt(id: string, pages: LoganPage[]): Promise<void> {
  await inTx(async (c) => {
    const job = await running(c, id);
    if (!job.setId) throw new ClaudeBuildFailure("Create the set (action \"set\") before reporting the pages built.", 409);
    const at = new Date().toISOString();
    const log = [...job.log, { at, step: "upload", detail: `${pages.length} page dựng xong trong store Logan — chờ upload .pagefly` }].slice(-200);
    await c.query(
      `update claude_build_jobs
          set status = 'export', logan_pages = $2, progress = greatest(progress, 95), log = $3, heartbeat_at = now()
        where id = $1`,
      [id, JSON.stringify(pages), JSON.stringify(log)],
    );
  });
}

/**
 * The admin's "Chờ upload .pagefly": a build that stopped (failed, cancelled)
 * or finished with HTML only is counted as built — its set has every page's
 * HTML — and waits for the .pagefly files on the panel, like a build the
 * routine finished in the Logan store. `pages` names the set's pages.
 */
export async function awaitExport(id: string, pages: LoganPage[]): Promise<void> {
  const p = await ready();
  const at = new Date().toISOString();
  const { rowCount } = await p.query(
    `update claude_build_jobs
        set status = 'export', logan_pages = $2, error = null, progress = greatest(progress, 95), heartbeat_at = now(),
            log = (log || jsonb_build_array(jsonb_build_object('at', $3::text, 'step', 'upload', 'detail', 'Admin chuyển sang chờ upload .pagefly')))
      where id = $1 and status in ('failed', 'cancelled', 'done') and set_id is not null`,
    [id, JSON.stringify(pages), at],
  );
  if (!rowCount) throw new ClaudeBuildFailure("Chỉ bộ đã có set (lỗi, đã huỷ hoặc xong) mới chuyển sang chờ .pagefly được.", 409);
}

/**
 * Hoàn thành: an admin closes a failed or cancelled build by hand — taken as
 * built with every file in. It leaves Lỗi / Huỷ for Đã build; finished_at is
 * kept (when it stopped), so no new "ended" notice fires.
 */
export async function completeJob(id: string, pages: number): Promise<void> {
  const p = await ready();
  const at = new Date().toISOString();
  const { rowCount } = await p.query(
    `update claude_build_jobs
        set status = 'done', progress = 100, pages = $2, error = null, cancel_requested = false,
            finished_at = coalesce(finished_at, now()),
            log = (log || jsonb_build_array(jsonb_build_object('at', $3::text, 'step', 'upload', 'detail', 'Admin đánh dấu hoàn thành')))
      where id = $1 and status in ('failed', 'cancelled')`,
    [id, pages, at],
  );
  if (!rowCount) throw new ClaudeBuildFailure("Chỉ bộ lỗi hoặc đã huỷ mới đánh dấu hoàn thành được.", 409);
}

/** Every page of a set waiting for its export has its .pagefly now: done. */
export async function completeExport(id: string, pages: number): Promise<void> {
  const p = await ready();
  await p.query(
    `update claude_build_jobs set status = 'done', progress = 100, pages = $2, finished_at = now(), heartbeat_at = now()
      where id = $1 and status = 'export'`,
    [id, pages],
  );
}

/** Builds that ended (done or failed) in the last `hours` — the admin's sound notice. */
export async function endedJobs(hours: number): Promise<{ id: string; status: string; setName: string | null; pages: number; finishedAt: string }[]> {
  const p = await ready();
  const { rows } = await p.query(
    `select id, status, set_name, pages, coalesce(finished_at, heartbeat_at) as at, logan_pages from claude_build_jobs
      where (status in ('done', 'failed') and finished_at > now() - make_interval(hours => $1))
         or (status = 'export' and heartbeat_at > now() - make_interval(hours => $1))
      order by 5`,
    [hours],
  );
  /* "export" too: the set is built in the Logan store and waits for someone to export it. */
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    setName: r.set_name ?? null,
    pages: r.status === "export" && Array.isArray(r.logan_pages) ? r.logan_pages.length : Number(r.pages ?? 0),
    finishedAt: new Date(r.at).toISOString(),
  }));
}

export async function failJob(id: string, error: string): Promise<void> {
  await inTx(async (c) => {
    await running(c, id);
    await c.query(`update claude_build_jobs set status = 'failed', error = $2, finished_at = now() where id = $1`, [id, error.slice(0, 1000)]);
  });
}

/* ---- firing the routine --------------------------------------------------------- */

/* The "Claude Build PFD" routine's API trigger. The URL alone fires nothing —
   the token (CLAUDE_BUILD_TRIGGER_TOKEN, or the panel's) is the secret — so
   it is kept here; CLAUDE_BUILD_TRIGGER_URL overrides it. */
const TRIGGER_URL = "https://api.anthropic.com/v1/claude_code/routines/trig_013EEF61JVUgQdM3WfY5iYBz/fire";
const MAIN_URL = () => process.env.CLAUDE_BUILD_TRIGGER_URL || TRIGGER_URL;

/** The main account's token: the VPS env first, else the one pasted in the panel. */
async function mainToken(): Promise<{ token: string | null; from: "env" | "panel" | null }> {
  const env = process.env.CLAUDE_BUILD_TRIGGER_TOKEN?.trim();
  if (env) return { token: env, from: "env" };
  const saved = await rawSetting("trigger_token");
  return saved ? { token: saved, from: "panel" } : { token: null, from: null };
}

/* ---- more Claude accounts ------------------------------------------------------
   The same routine, set up in another Claude account (when this one runs out
   of usage): its own trigger URL and token, saved here. One of them — or the
   main account above — is the ACTIVE one, the one "Start build" and every
   fire calls; switching is one press in the panel. Tokens are never sent
   back to a browser, only their last 4 characters. */
const MAIN = "main";
export const TRIGGER_URL_RE = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]{10,60}\/fire$/;
type TriggerAccount = { id: string; name: string; url: string; token: string; addedAt: string };

const routineId = (url: string) => /routines\/(trig_[A-Za-z0-9]+)/.exec(url)?.[1] ?? null;

async function extraAccounts(): Promise<TriggerAccount[]> {
  const raw = await rawSetting("trigger_accounts");
  try {
    return raw ? (JSON.parse(raw) as TriggerAccount[]) : [];
  } catch {
    return [];
  }
}

/** The account every fire uses: the one picked in the panel, else the main one. */
async function activeAccount(): Promise<{ id: string; name: string; url: string; token: string | null }> {
  const id = (await rawSetting("trigger_active")) ?? MAIN;
  if (id !== MAIN) {
    const a = (await extraAccounts()).find((x) => x.id === id);
    if (a) return a;
  }
  return { id: MAIN, name: "Tài khoản chính", url: MAIN_URL(), token: (await mainToken()).token };
}

export async function addTriggerAccount(name: string, url: string, token: string): Promise<void> {
  const n = name.trim().slice(0, 60);
  const u = url.trim();
  const t = token.trim();
  if (!n) throw new ClaudeBuildFailure("Đặt tên cho tài khoản.");
  if (!TRIGGER_URL_RE.test(u)) throw new ClaudeBuildFailure("URL phải có dạng https://api.anthropic.com/v1/claude_code/routines/trig_…/fire");
  if (!TRIGGER_TOKEN_RE.test(t)) throw new ClaudeBuildFailure("Token phải có dạng sk-ant-oat01-…");
  const list = await extraAccounts();
  if (list.length >= 10) throw new ClaudeBuildFailure("Tối đa 10 tài khoản.");
  const same = list.find((a) => a.url === u);
  const next = same
    ? list.map((a) => (a.url === u ? { ...a, name: n, token: t } : a))
    : [...list, { id: `acc_${Date.now().toString(36)}`, name: n, url: u, token: t, addedAt: new Date().toISOString() }];
  await writeSetting("trigger_accounts", JSON.stringify(next));
}

export async function removeTriggerAccount(id: string): Promise<void> {
  if (id === MAIN) throw new ClaudeBuildFailure("Tài khoản chính không xoá ở đây.");
  await writeSetting("trigger_accounts", JSON.stringify((await extraAccounts()).filter((a) => a.id !== id)));
  if ((await rawSetting("trigger_active")) === id) await writeSetting("trigger_active", MAIN);
}

/** One press: from now on every fire goes to this account — and the queue is handed to it at once. */
export async function switchTriggerAccount(id: string): Promise<void> {
  if (id !== MAIN && !(await extraAccounts()).some((a) => a.id === id)) throw new ClaudeBuildFailure("Không có tài khoản này.", 404);
  await writeSetting("trigger_active", id);
  const p = await ready();
  const { rows } = await p.query(`select count(*)::int as n from claude_build_jobs where status = 'queued'`);
  if (rows[0].n > 0) await fireTrigger("switched account", true);
}

/**
 * Starts the routine now, through its API trigger — `POST …/routines/<id>/fire`
 * with the trigger's own bearer token and an `anthropic-version` header
 * (https://platform.claude.com/docs/en/api/claude-code/routines-fire). It
 * answers once the session exists; the session then works through the queue.
 *
 * IN PARALLEL, UP TO MAX_SESSIONS. Each fire opens a new session, which
 * claims the oldest queued job (claim skips locked rows, so two sessions never
 * take the same one) — a set queued while another builds starts at once
 * instead of waiting hours. When MAX_SESSIONS builds are already running (and
 * alive) nothing is fired: those sessions claim the queued jobs as they
 * finish. Without a trigger configured the jobs wait for the routine's
 * schedule — slower, nothing lost. Never throws; the panel shows the result.
 */
/** How many builds may run at once — each in its own routine session. */
const MAX_SESSIONS = 3;

export async function fireTrigger(reason: string, force = false): Promise<void> {
  const account = await activeAccount();
  const token = account.token;
  if (!token) {
    await writeSetting("trigger", JSON.stringify({ at: new Date().toISOString(), result: "Chưa cấu hình API trigger — chờ lịch chạy của routine" }));
    return;
  }
  if (!force) {
    const p = await ready();
    const { rows } = await p.query(
      `select count(*)::int as n from claude_build_jobs where status = 'running' and coalesce(heartbeat_at, started_at) > now() - interval '10 minutes'`,
    );
    if (rows[0].n >= MAX_SESSIONS) {
      await writeSetting(
        "trigger",
        JSON.stringify({ at: new Date().toISOString(), result: `Đang có ${rows[0].n} phiên chạy song song — bộ mới chờ một phiên rảnh` }),
      );
      return;
    }
  }
  let result: string;
  let session: string | null = null;
  try {
    const res = await fetch(account.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ text: `PageFly Design Claude Build (${reason}): claim and build every queued set.` }),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
    const body = (await res.json().catch(() => null)) as { claude_code_session_url?: string; error?: { message?: string } } | null;
    if (res.ok) {
      session = body?.claude_code_session_url ?? null;
      result = `Đã gọi routine (${account.name})`;
    } else {
      result = `Routine ${account.name} từ chối (${res.status}${body?.error?.message ? `: ${body.error.message.slice(0, 120)}` : ""})`;
      console.error("[claude-build] trigger", res.status, body);
    }
  } catch (err) {
    result = "Không gọi được routine";
    console.error("[claude-build] trigger", err);
  }
  await writeSetting("trigger", JSON.stringify({ at: new Date().toISOString(), result, session }));
}
