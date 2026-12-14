import Link from "next/link";
import { StopList } from "@/components/admin/section/StopList";
import { AdminShell } from "@/components/admin/AdminShell";
import { adminGate } from "@/components/admin/adminGate";
import { CrispLink, Pill } from "@/components/admin/upsell/bits";
import { EmptyState, FunnelTiles, Panel, RunStatus, SectionTabs, fmt, pct, type SectionTab, type Tile } from "@/components/admin/section/Section";
import { CaseButtons, MessageBox, ModeSwitch, RemindButton, RunControls, SettingsForm } from "@/components/admin/rso/Controls";
import { vnTime } from "@/lib/ucp2/core";
import { refreshPendingMessages, type JobState, type RemindState } from "@/lib/rso/core";
import { getState, hasRsoDatabase } from "@/lib/rso/db";
import { FUNNEL_FILTERS, RSO_TABS, funnel, isFunnelFilter, listTargets, recentUpgrades, tabCounts, type FunnelFilter, type RsoTab } from "@/lib/rso/queries";
import { RSO_HELP, RSO_NUMERIC, getRsoSettings, runState } from "@/lib/rso/settings";
import { INTENT_LABEL, MOOD_LABEL, STAGE_LABEL, STATUS_LABEL, UPGRADE_KIND_LABEL, productNames, upgradeKind, type RsoTarget } from "@/lib/rso/types";

/* /design/admin/radar-sold-out — Radar Sold Out: the Radar's "Tell them a
   product is out of stock" rows → a heads-up on Crisp → restocked? → a
   review request. The funnel, what needs a person, every store sent, every
   store left out and why. */

export const metadata = { title: "Radar Sold Out — PageFly Design Admin" };
export const dynamic = "force-dynamic";

const HREF = "/design/admin/radar-sold-out";
const short = (t: string | null) => (t ? vnTime(t).slice(5, 16) : "");

export default async function RsoPage(props: PageProps<"/design/admin/radar-sold-out">) {
  const gate = await adminGate("rso");
  if (gate) return gate;
  if (!hasRsoDatabase())
    return (
      <AdminShell current="rso" title="Radar Sold Out">
        <p className="text-pf-muted">Cần Postgres (DATABASE_URL).</p>
      </AdminShell>
    );

  const sp = await props.searchParams;
  const tab = (RSO_TABS.some((t) => t.id === sp.tab) ? sp.tab : "todo") as RsoTab;
  const q = typeof sp.q === "string" && sp.q ? sp.q : undefined;
  const filter = isFunnelFilter(sp.f) ? sp.f : undefined;
  /* drafts made before the current message form are rewritten once, before they are shown */
  await refreshPendingMessages().catch(() => 0);
  const [run, cfg, f, counts, job, ups, remind] = await Promise.all([
    runState(),
    getRsoSettings(),
    funnel(),
    tabCounts(),
    getState<JobState>("last_job"),
    recentUpgrades(),
    getState<RemindState>("remind"),
  ]);

  const step = (key: FunnelFilter, label: string, n: number, of: number | null, note?: string): Tile => ({
    key,
    label,
    n,
    note: `${of === null ? `${fmt(f.skipped)} bị loại` : pct(n, of)}${note ? ` · ${note}` : ""}`,
    href: filter === key ? HREF : `${HREF}?f=${key}#list`,
    active: filter === key,
  });
  const tiles: Tile[] = [
    step("found", "Tìm thấy", f.found - f.skipped, null),
    step("sent", "Đã gửi", f.sent, f.found - f.skipped),
    step("read", "Đã xem", f.read, f.sent),
    step("replied", "Khách trả lời", f.replied, f.sent),
    step("reminded", "Đã nhắc lại", f.reminded, f.stock_out, `${f.remind_queued ? `${fmt(f.remind_queued)} chờ gửi · ` : ""}${fmt(f.remind_read)} đã xem · ${fmt(f.remind_replied)} trả lời`),
    step("upgraded", "Đã nâng cấp", f.upgraded, f.sent, `${f.upgraded_organic} organic · ${f.upgraded_normal} thường${f.upgraded_mrr ? ` · +$${Math.round(f.upgraded_mrr)}` : ""}`),
    step("restocked", "Đã nhập hàng", f.restocked, f.checked),
    step("review_asked", "Đã xin review", f.review_asked, f.restocked),
    step("review_read", "Đã xem tin xin review", f.review_read, f.review_asked),
    step(
      "review_clicked",
      "Đã click review",
      f.review_clicked,
      f.review_asked,
      [`${pct(f.review_clicked, f.review_read)} số đã xem`, f.review_clicks > f.review_clicked ? `${fmt(f.review_clicks)} lượt click` : ""].filter(Boolean).join(" · "),
    ),
    step("reviewed", "Đã review", f.reviewed, f.review_asked),
  ];

  let body: React.ReactNode;
  if (filter) {
    const rows = await listTargets(tab, q, filter);
    body = (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-pf-body">
            Đang xem: <b className="text-pf-text">{FUNNEL_FILTERS[filter].label}</b> · {fmt(rows.length)} store{rows.length >= 300 ? " (300 gần nhất)" : ""}
          </span>
          <Link href={HREF} className="font-semibold text-pf-primary-hi hover:underline">
            Bỏ lọc
          </Link>
        </div>
        {rows.length === 0 && <EmptyState />}
        {rows.map((t) => (
          <Card key={t.id} t={t} todo={false} />
        ))}
      </div>
    );
  } else if (tab === "settings") {
    body = (
      <div className="grid gap-4">
        <StopList section="rso" what="báo hết hàng, nhắc lại hay xin review" />
        <SettingsForm initial={cfg} help={RSO_HELP} numeric={RSO_NUMERIC} />
      </div>
    );
  } else {
    const rows = await listTargets(tab, q);
    body =
      tab === "skipped" ? (
        <SkippedTable rows={rows} />
      ) : (
        <div className="grid gap-3">
          {tab === "todo" && (
            <Panel title="Chế độ gửi">
              <ModeSwitch mode={cfg.mode} />
            </Panel>
          )}
          {rows.length === 0 && <EmptyState />}
          {rows.map((t) => (
            <Card key={t.id} t={t} todo={tab === "todo"} />
          ))}
        </div>
      );
  }

  const tabs: SectionTab[] = RSO_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    href: t.id === "todo" ? HREF : `${HREF}?tab=${t.id}`,
    count: t.id === "settings" ? undefined : counts[t.id],
    tone: t.id === "todo" ? "urgent" : undefined,
  }));

  return (
    <AdminShell
      current="rso"
      title="Radar Sold Out"
      subtitle="Radar AC2 báo page đang bán sản phẩm hết hàng → nhắc khách trên Crisp → khách nhập hàng → xin review (App Store, hoặc Trustpilot nếu đã review ≥4★). Haiku đọc phản hồi."
      actions={<RunControls on={run.on} />}
    >
      <div className="grid gap-4">
        <RunStatus
          on={run.on}
          text={run.on ? `từ ${short(run.at)} (${run.by.replace(/^admin:/, "")})` : "không quét, không gửi, không theo dõi — bấm Bắt đầu để chạy"}
          pills={<Pill tone={cfg.mode === "auto" ? "primary" : "muted"}>{cfg.mode === "auto" ? "Tự động gửi" : "Chờ duyệt rồi gửi"}</Pill>}
          detailsWarn={(job?.errors.length ?? 0) > 0}
          details={
            job && (
              <>
                {job.scan && (
                  <p>
                    Radar: {job.scan.rows} dòng hết hàng, lấy {job.scan.taken}, loại {job.scan.skipped}
                    {job.scan.notSelling ? ` (${job.scan.notSelling} store đang ngừng bán)` : ""}
                  </p>
                )}
                {job.scan?.tradeUnknown && <p>Radar không gửi kèm số đơn hàng, chưa lọc được store ngừng bán — dữ liệu Radar có: {job.scan.tradeUnknown}</p>}
                {job.checked && (
                  <p>
                    Kiểm tra: nhập hàng {job.checked.restocked}, vẫn hết {job.checked.still}, review {job.checked.reviewed}
                  </p>
                )}
                {job.errors.length > 0 && <p className="text-pf-danger">Lỗi: {job.errors.join(" | ")}</p>}
              </>
            )
          }
        >
          {job && (
            <p>
              Lần chạy gần nhất {short(job.at)}
              {job.upgraded ? ` · ${job.upgraded} store mới nâng cấp` : ""} · {fmt(f.visits_saved)} lượt xem/tháng đã quay lại page mua được hàng · {fmt(f.stopped)} khách không muốn liên hệ thêm
            </p>
          )}
        </RunStatus>

        <FunnelTiles tiles={tiles} />

        <Panel
          title="Nhắc lại store vẫn hết hàng"
          note="Mở trực tiếp page của từng store đã gửi (gửi trước đó ít nhất 1 ngày): sản phẩm vẫn hết hàng → gửi tin nhắc ưu tiên nhập hàng vào hội thoại Crisp, note và resolve; đã có hàng → chuyển Đã nhập hàng; không đọc được → để yên. Mỗi store chỉ nhắc 1 lần."
          actions={run.on ? <RemindButton running={!!remind?.running} eligible={f.remind_eligible} /> : undefined}
        >
          {remind && (
            <div className="text-pf-faint">
              {remind.running ? "Đang kiểm tra" : "Lần kiểm tra"} {short(remind.at)} ({remind.by.replace(/^admin:/, "")}) · {remind.done}/{remind.total} store · vẫn hết hàng{" "}
              <b className="text-pf-text">{remind.out}</b> · đã có hàng <b className="text-pf-text">{remind.in}</b> · không đọc được {remind.unknown}
              {remind.error && <span className="text-pf-danger"> · lỗi: {remind.error}</span>}
            </div>
          )}
          {(f.reminded > 0 || f.remind_queued > 0 || f.remind_failed > 0) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-pf-body">
              <span>
                Đã nhắc lại <b className="text-pf-text">{fmt(f.reminded)}</b>
              </span>
              {f.remind_queued > 0 && <span className="text-pf-warn">đang chờ gửi {fmt(f.remind_queued)} (đợi hội thoại yên 30 phút)</span>}
              {f.remind_failed > 0 && <span className="text-pf-danger">lỗi gửi {fmt(f.remind_failed)} (ở Cần làm)</span>}
              <span>
                đã xem tin nhắc <b className="text-pf-text">{fmt(f.remind_read)}</b> ({pct(f.remind_read, f.reminded)})
              </span>
              <span>
                trả lời sau tin nhắc <b className="text-pf-text">{fmt(f.remind_replied)}</b>
              </span>
              <span className="text-pf-faint">
                kiểm tra trực tiếp: {fmt(f.stock_out)} vẫn hết · {fmt(f.stock_in)} đã có hàng · {fmt(f.stock_unknown)} không đọc được
              </span>
            </div>
          )}
        </Panel>
        {ups.length > 0 && (
          <Panel
            title={`Store đã nâng cấp gần đây · ${f.upgraded} store (${f.upgraded_organic} organic · ${f.upgraded_normal} thường)`}
            actions={
              <Link href={`${HREF}?tab=upgraded`} className="font-semibold text-pf-primary-hi hover:underline">
                Xem tất cả →
              </Link>
            }
          >
            <ul className="grid gap-1">
              {ups.map((t) => (
                <li key={t.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-pf-faint">{short(t.upgraded_at)}</span>
                  <strong className="text-pf-text">{t.store_name || t.store_domain}</strong>
                  <span className="text-pf-body">
                    {t.upgraded_from ?? "?"} → {t.upgraded_to ?? "?"}
                    {t.upgraded_price ? ` ($${Number(t.upgraded_price)})` : ""}
                  </span>
                  <Pill tone={upgradeKind(t) === "organic" ? "ok" : "muted"}>{upgradeKind(t) === "organic" ? "Organic · đã xem tin" : "Thường · chưa xem tin"}</Pill>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <SectionTabs
          id="list"
          tabs={tabs}
          current={filter ? null : tab}
          search={tab === "settings" ? undefined : { action: HREF, q, hidden: { tab, f: filter } }}
        />
        {body}
      </div>
    </AdminShell>
  );
}

function Card({ t, todo }: { t: RsoTarget; todo: boolean }) {
  const stage = t.stage ? STAGE_LABEL[t.stage] ?? t.stage : null;
  const tone = t.stage === "stopped" ? "bad" : t.stage === "reviewed" ? "ok" : t.stage?.startsWith("restocked") ? "ok" : "muted";
  const heads = t.status === "pending" || t.status === "failed" || t.status === "approved";
  const review = t.review_status === "pending" || t.review_status === "failed" || t.review_status === "approved";
  return (
    <article className="grid gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4 text-[13px]">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-[14px] text-pf-text">{t.store_name || t.store_domain}</strong>
            <span className="text-pf-faint">{t.store_domain}</span>
            <Pill>{STATUS_LABEL[t.status] ?? t.status}</Pill>
            {stage && <Pill tone={tone}>{stage}</Pill>}
            {t.radar_group && <Pill tone="warn">Cũng ở Keep</Pill>}
            {t.reviewed_before && <Pill tone="ok">Đã review trước đó</Pill>}
          </div>
          <div className="text-pf-body">
            {productNames(t.pages).join(", ")} · <b className="text-pf-text">{fmt(t.visits)}</b> lượt xem/tháng
            {t.pf_plan && <span className="text-pf-faint"> · {t.pf_plan}</span>}
          </div>
          <div className="flex flex-wrap gap-x-3 text-[12px]">
            {t.pages.slice(0, 4).map((p) => (
              <a key={p.path} href={`https://${t.store_domain}${p.path}`} target="_blank" rel="noreferrer" className="text-pf-primary-hi hover:underline">
                {p.title.slice(0, 50)}
              </a>
            ))}
          </div>
        </div>
        <div className="grid justify-items-end gap-1 text-[12px] text-pf-faint">
          <CrispLink href={t.ticket_link} />
          {t.sent_at && <span>Gửi {short(t.sent_at)}{t.read_at ? " · đã xem" : ""}</span>}
          {t.reminder_sent_at && <span>Nhắc lại {short(t.reminder_sent_at)}{t.reminder_read_at ? " · đã xem" : ""}</span>}
          {t.reminder_status === "approved" && <span className="text-pf-warn">Tin nhắc chờ gửi</span>}
          {t.stock_state && (
            <span className={t.stock_state === "out" ? "text-pf-danger" : t.stock_state === "in" ? "text-pf-success" : ""}>
              Kiểm tra {short(t.stock_checked_at)}: {t.stock_state === "out" ? "vẫn hết hàng" : t.stock_state === "in" ? "đã có hàng" : "không đọc được"}
            </span>
          )}
          {t.review_asked_at && (
            <span>
              Xin review{t.review_where === "trustpilot" ? " Trustpilot" : ""} {short(t.review_asked_at)}
              {t.review_read_at ? " · đã xem" : ""}
            </span>
          )}
          {t.review_clicked_at && (
            <span className="text-pf-success">
              Đã click link review {short(t.review_clicked_at)}
              {t.review_clicks > 1 ? ` (${t.review_clicks} lần)` : ""}
            </span>
          )}
          {t.app_review ? <span className="text-pf-success">{t.app_review}★</span> : null}
          {t.upgraded_at && (
            <span className="text-right text-pf-success">
              Nâng cấp {short(t.upgraded_at)} · {t.upgraded_from ?? "?"} → {t.upgraded_to ?? "?"}
              {t.upgraded_price ? ` ($${Number(t.upgraded_price)})` : ""}
              <br />
              <b>{UPGRADE_KIND_LABEL[upgradeKind(t)!]}</b>
            </span>
          )}
        </div>
      </header>

      {t.last_reply_text && (
        <div className="grid gap-1 rounded-pf-md bg-pf-bg-deep px-3 py-2">
          <div className="flex flex-wrap gap-2 text-[12px]">
            {t.reply_intent && <Pill tone="primary">{INTENT_LABEL[t.reply_intent] ?? t.reply_intent}</Pill>}
            {t.mood && <Pill tone={t.mood === "unhappy" ? "bad" : t.mood === "happy" ? "ok" : "muted"}>{MOOD_LABEL[t.mood] ?? t.mood}</Pill>}
            {t.mood_note && <span className="text-pf-muted">{t.mood_note}</span>}
          </div>
          <p className="whitespace-pre-wrap text-pf-body">{t.last_reply_text}</p>
        </div>
      )}
      {(t.error || t.review_error || t.reminder_error) && <p className="text-[12px] text-pf-danger">{t.error || t.review_error || t.reminder_error}</p>}

      {todo && heads && <MessageBox id={t.id} status={t.status} message={t.message ?? ""} />}
      {todo && review && (
        <div className="grid gap-1">
          <span className="text-[12px] font-semibold text-pf-success">Store đã nhập hàng — tin xin review{t.review_where === "trustpilot" ? " Trustpilot (đã review App Store)" : ""}</span>
          <MessageBox id={t.id} status={t.review_status!} message={t.review_message ?? ""} review />
        </div>
      )}
      {t.status === "sent" && <CaseButtons id={t.id} manual={t.stage === "manual"} reminderFailed={t.reminder_status === "failed"} />}
    </article>
  );
}

function SkippedTable({ rows }: { rows: RsoTarget[] }) {
  if (!rows.length) return <p className="text-[13px] text-pf-muted">Chưa có store nào bị loại.</p>;
  return (
    <div className="overflow-x-auto rounded-pf-card border border-pf-border">
      <table className="w-full text-[12.5px]">
        <thead className="bg-pf-card-hi text-left text-pf-muted">
          <tr>
            <th className="px-3 py-2 font-semibold">Store</th>
            <th className="px-3 py-2 font-semibold">Sản phẩm</th>
            <th className="px-3 py-2 text-right font-semibold">Lượt xem</th>
            <th className="px-3 py-2 font-semibold">Lý do</th>
            <th className="px-3 py-2 font-semibold">Lúc</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-pf-border">
              <td className="px-3 py-2 text-pf-text">{t.store_domain}</td>
              <td className="px-3 py-2 text-pf-body">{productNames(t.pages).join(", ")}</td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(t.visits)}</td>
              <td className="px-3 py-2 text-pf-muted">{t.skip_reason}</td>
              <td className="px-3 py-2 text-pf-faint">{short(t.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
