import Link from "next/link";
import { StopList } from "@/components/admin/section/StopList";
import { AdminShell } from "@/components/admin/AdminShell";
import { ReportsLink } from "@/components/admin/reports/ReportsLink";
import { adminGate } from "@/components/admin/adminGate";
import { Pager, Panel, SectionTabs, type SectionTab } from "@/components/admin/section/Section";
import { Pill } from "@/components/admin/upsell/bits";
import { AbView } from "@/components/admin/ursp/AbView";
import { QueueSection, SentTable, SkippedTable } from "@/components/admin/ursp/Cases";
import { ModeSwitch, RunControls, SettingsForm, SheetSync, SlackCard } from "@/components/admin/ursp/Controls";
import { Filters } from "@/components/admin/ursp/Filters";
import { AfterDone, Days, RecentRecap, SegmentPanel } from "@/components/admin/ursp/Overview";
import { StatusBar } from "@/components/admin/ursp/Status";
import { WhatsappList, WhatsappNav } from "@/components/admin/ursp/Whatsapp";
import { HREF, SAMPLE_STORE } from "@/components/admin/ursp/shared";
import { vnTime } from "@/lib/ucp2/core";
import { abMode, composeMessage, offerUntil, reviewMessages, withDeadline, type ActiveResult, type BackfillState, type JobState, type RecapResult } from "@/lib/ursp/core";
import { getState, hasUrspDatabase } from "@/lib/ursp/db";
import { slackIdsAsTyped, tsOnShift } from "@/lib/ursp/slack";
import { connectionStates } from "@/lib/storeSetUpsell/settings";
import { LOG_SHEET_URL, logSheetEmail, type SheetLogState } from "@/lib/ursp/sheetLog";
import {
  URSP_TABS,
  abBySegment,
  abStats,
  byDay,
  countAgreedUnsent,
  isWhatsappPart,
  listTargets,
  notesFor,
  recentRecapRows,
  segmentStats,
  tabCounts,
  type AbArm,
  type UrspFilters,
  type UrspTab,
} from "@/lib/ursp/queries";
import { URSP_HELP, URSP_NUMERIC, campaignOver, getUrspSettings, runState } from "@/lib/ursp/settings";

/* /design/admin/responsive — Upsell Responsive: Logan offers customers a
   free review of their pages' responsive layout, and free fixes. Two
   segments — Recap (a new support ticket in the Recap sheet) and Active (a
   store active today that has not talked to support) — each with how many
   stores were found, left out and why, sent, and what came of it.

   This file reads the data and lays the screen out in the admin's one
   format (components/admin/section); the parts live in components/admin/ursp:
     Status    running / paused, the mode, the last run
     Overview  Tổng quan — results, the two segments, by day, how it works
     Cases     the lists — Đã gửi and after, Chờ gửi, Bị loại
     Whatsapp  WhatsApp — numbers and the message to copy, sent by hand
     AbView    A/B test — the record of the test B won
     Filters   the filter bar
     Controls  every button (client) */

export const metadata = { title: "Upsell Responsive — PageFly Design Admin" };
export const dynamic = "force-dynamic";

/** Tabs whose count is work waiting — amber while it is not 0. */
const URGENT = new Set<UrspTab>(["queue", "agreed", "whatsapp"]);

export default async function UrspPage(props: PageProps<"/design/admin/responsive">) {
  const gate = await adminGate("ursp");
  if (gate) return gate;

  if (!hasUrspDatabase())
    return (
      <AdminShell current="ursp" title="Upsell Responsive">
        <p className="text-pf-muted">Cần Postgres (DATABASE_URL).</p>
      </AdminShell>
    );

  const sp = await props.searchParams;
  const one = (k: string) => {
    const v = sp[k];
    return typeof v === "string" && v ? v : undefined;
  };
  const tab = (URSP_TABS.some((t) => t.id === one("tab")) ? one("tab") : "overview") as UrspTab;
  const f: UrspFilters = {
    q: one("q"),
    seg: one("seg"),
    from: one("from"),
    to: one("to"),
    reason: one("reason"),
    intent: one("intent"),
    mood: one("mood"),
    seen: one("seen"),
    variant: one("variant"),
    outcome: one("outcome"),
    open: one("open"),
    wa: tab === "whatsapp" ? (isWhatsappPart(one("wa")) ? one("wa") : "todo") : undefined,
    page: Number(one("page")) || 1,
  };
  const qs = (patch: Record<string, string | undefined>) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries({ tab, q: f.q, seg: f.seg, from: f.from, to: f.to, reason: f.reason, intent: f.intent, mood: f.mood, seen: f.seen, variant: f.variant, outcome: f.outcome, open: f.open, wa: f.wa, ...patch }))
      if (v && !(k === "tab" && v === "overview") && !(k === "wa" && v === "todo")) s.set(k, v);
    const t = s.toString();
    return t ? `${HREF}?${t}` : HREF;
  };

  const [run, cfg, counts, recap, active, job, backfill] = await Promise.all([
    runState(),
    getUrspSettings(),
    tabCounts(),
    getState<RecapResult>("recap"),
    getState<ActiveResult>("active"),
    getState<JobState>("job"),
    getState<BackfillState>("recap_backfill"),
  ]);

  let body: React.ReactNode;
  if (tab === "overview") {
    const [stats, days, recent, arms, sheetLog] = await Promise.all([segmentStats(f), byDay(), recentRecapRows(), abStats(), getState<SheetLogState>("sheet_log")]);
    const rate = (a: AbArm) => (a.sent ? `${((a.replied / a.sent) * 100).toFixed(1)}%` : "—");
    body = (
      <>
        <AfterDone s={[stats.recap, stats.active]} sentA={arms.A.sent} sentB={arms.B.sent} />
        <div className="grid gap-4 xl:grid-cols-2">
          {(["recap", "active"] as const).map((seg) => (
            <SegmentPanel key={seg} seg={seg} s={stats[seg]} href={qs} />
          ))}
        </div>
        <Days rows={days} />
        {arms.A.sent + arms.B.sent + arms.B.held > 0 && (
          <Link href={`${HREF}?tab=ab`} className="flex flex-wrap items-center gap-2 rounded-pf-card border border-pf-border bg-pf-card px-4 py-2.5 text-[13px] transition-colors hover:border-pf-primary">
            <strong className="text-pf-text">A/B test:</strong>
            {abMode(cfg) !== "split" && <Pill tone="ok">Đã kết thúc · bản {abMode(cfg)} thắng</Pill>}
            <span className="text-pf-body">
              Bản A: <b className="text-pf-text">{arms.A.sent}</b> gửi · {rate(arms.A)} phản hồi · Bản B: <b className="text-pf-text">{arms.B.sent}</b> gửi
              {arms.B.sent ? ` · ${rate(arms.B)} phản hồi` : ""}
            </span>
            <span className="ml-auto text-pf-primary-hi">Xem báo cáo A/B test →</span>
          </Link>
        )}
        <SheetSync
          url={LOG_SHEET_URL}
          at={sheetLog ? vnTime(sheetLog.at).slice(0, 16) : null}
          ok={sheetLog?.ok ?? false}
          cases={sheetLog?.cases ?? null}
          error={sheetLog?.error ?? null}
          email={logSheetEmail()}
        />
        <RecentRecap rows={recent} />
      </>
    );
  } else if (tab === "settings") {
    const conn = (await connectionStates()).find((c) => c.key === "ursp_slack_bot_token");
    const agreedSlack = await countAgreedUnsent();
    const sample = (segment: "recap" | "active" | "followup", key: "recap_template" | "active_template" | "followup_template") =>
      withDeadline(composeMessage(segment, SAMPLE_STORE, { ...cfg, [key]: "" }), offerUntil(cfg));
    body = (
      <div className="grid gap-4">
        <StopList section="ursp" what="gửi offer responsive, nhắc lại hay xin review" />
        <SlackCard token={{ from: conn?.from ?? null, hint: conn?.hint ?? null }} channel={cfg.slack_channel} onShift={tsOnShift(cfg.ts_roster)} fallback={cfg.sender_name} ids={slackIdsAsTyped(cfg.slack_ts_ids)} agreed={agreedSlack} />
        <SettingsForm
          initial={cfg}
          help={URSP_HELP}
          numeric={URSP_NUMERIC}
          samples={{
            recap_template: sample("recap", "recap_template"),
            active_template: sample("active", "active_template"),
            followup_template: sample("followup", "followup_template"),
            review_thanks_template: reviewMessages(SAMPLE_STORE, { ...cfg, review_thanks_template: "" }).thanks,
            review_ask_template: reviewMessages(SAMPLE_STORE, { ...cfg, review_ask_template: "" }).ask,
          }}
        />
      </div>
    );
  } else if (tab === "ab") {
    const [arms, held, bySeg, abState] = await Promise.all([
      abStats(),
      listTargets("ab", { ...f, page: f.page }),
      abBySegment(),
      getState<{ mode: string; by: string | null; at: string }>("ab_mode"),
    ]);
    body = (
      <AbView
        arms={arms}
        bySeg={bySeg}
        held={held}
        heldHref={(p) => qs({ page: String(p) })}
        auto={cfg.mode === "auto"}
        mode={abMode(cfg)}
        stopped={abMode(cfg) === "split" ? null : abState}
        messages={{
          A: withDeadline(composeMessage("recap", SAMPLE_STORE, cfg, "A"), offerUntil(cfg)),
          B: withDeadline(composeMessage("recap", SAMPLE_STORE, cfg, "B"), offerUntil(cfg)),
          fA: withDeadline(composeMessage("followup", SAMPLE_STORE, cfg, "A"), offerUntil(cfg)),
          fB: withDeadline(composeMessage("followup", SAMPLE_STORE, cfg, "B"), offerUntil(cfg)),
        }}
      />
    );
  } else if (tab === "queue") {
    const all = { ...f, page: 1 };
    const [pending, waiting, failed] = await Promise.all([
      listTargets("queue", { ...all, status: "pending" }),
      listTargets("queue", { ...all, status: "waiting" }),
      listTargets("queue", { ...all, status: "failed" }),
    ]);
    body = (
      <>
        <Panel title="Chế độ gửi">
          <ModeSwitch mode={cfg.mode} />
        </Panel>
        {failed.total > 0 && <QueueSection title="Lỗi gửi" note="Gửi không được — xem lỗi, bấm Gửi lại hoặc Bỏ qua." list={failed} empty="" />}
        <QueueSection
          title="Chờ duyệt"
          note={`Tin mời và tin nhắc lại soạn sẵn, chờ bạn đọc / sửa rồi bấm Duyệt & gửi (chế độ Chờ duyệt). {deadline} trong tin mời được điền lúc gửi: ngày gửi + ${cfg.offer_days} ngày.`}
          list={pending}
          empty={cfg.mode === "auto" ? "Đang Tự động gửi — tin mới không vào đây." : "Không có tin nào chờ duyệt."}
        />
        <QueueSection
          title="Chờ gửi"
          note="Đã duyệt (hoặc tự động), sẽ gửi ở lần chạy tới. Tin mời mở hội thoại mới; tin nhắc lại đợi hội thoại đó yên rồi gửi."
          list={waiting}
          empty="Không có tin nào chờ gửi."
        />
      </>
    );
  } else if (tab === "whatsapp") {
    const list = await listTargets("whatsapp", f);
    const pager = <Pager list={list} href={(p) => qs({ page: String(p) })} />;
    body = (
      <>
        <Panel
          title="Gửi lại lời mời qua WhatsApp"
          note="Số lấy từ AC2 (số của store trên Shopify) và từ Crisp (số khách để lại). Bấm số để copy, bấm Copy nội dung để lấy tin, gửi từ điện thoại của bạn, rồi bấm Đánh dấu đã gửi. Hệ thống không tự gửi WhatsApp."
        >
          <WhatsappNav current={isWhatsappPart(f.wa) ? f.wa : "todo"} counts={counts} q={f.q} />
        </Panel>
        {pager}
        <WhatsappList rows={list.rows} cfg={cfg} />
        {list.total > 0 && pager}
      </>
    );
  } else {
    const list = await listTargets(tab, f);
    const notes = tab === "skipped" ? {} : await notesFor(list.rows.map((r) => r.id));
    const pager = <Pager list={list} href={(p) => qs({ page: String(p) })} />;
    body = (
      <>
        {pager}
        {tab === "skipped" ? <SkippedTable rows={list.rows} /> : <SentTable rows={list.rows} followupHours={cfg.followup_after_hours} notes={notes} focus={one("focus")} />}
        {list.total > 0 && pager}
      </>
    );
  }

  const tabs: SectionTab[] = URSP_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    href: t.id === "overview" ? HREF : `${HREF}?tab=${t.id}`,
    count: t.id === "overview" || t.id === "settings" ? undefined : t.id === "whatsapp" ? counts.wa_todo : t.id === "queue" ? counts.queue : counts[t.id],
    tone: t.id === "queue" && (counts.failed_any ?? 0) > 0 ? "broken" : URGENT.has(t.id) ? "urgent" : undefined,
    extra:
      t.id === "queue" && counts.pending > 0 ? <span className="rounded-pf-pill bg-pf-primary/15 px-1.5 text-[11px] text-pf-primary-hi">{counts.pending} chờ duyệt</span> : undefined,
  }));

  return (
    <AdminShell
      current="ursp"
      title="Upsell Responsive"
      subtitle={`Logan mời khách review responsive mọi page và sửa miễn phí, tới hết ${cfg.campaign_end.split("-").reverse().join("/")}. Hai phân khúc: Recap (ticket support mới) và Active (store hoạt động hôm nay).`}
      actions={
        <div className="flex flex-wrap items-start gap-2">
          <ReportsLink upsell="ursp" />
          <RunControls on={run.on} />
        </div>
      }
    >
      <div className="grid gap-4">
        <StatusBar run={run} cfg={cfg} over={campaignOver(cfg)} recap={recap} active={active} job={job} backfill={backfill} />
        <SectionTabs tabs={tabs} current={tab} />
        {tab !== "settings" && tab !== "ab" && <Filters tab={tab} f={f} />}
        {body}
      </div>
    </AdminShell>
  );
}
