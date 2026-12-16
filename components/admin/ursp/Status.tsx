import { Pill } from "@/components/admin/upsell/bits";
import { RunStatus } from "@/components/admin/section/Section";
import { RecapBackfill } from "./Controls";
import { firstOfMonth, short } from "./shared";
import { RECAP_SHEET_URL, recapServiceAccount, type ActiveResult, type BackfillState, type JobState, type RecapResult } from "@/lib/ursp/core";
import type { getUrspSettings, runState } from "@/lib/ursp/settings";

/* Running or paused, the mode, the offer, and — folded — how each source's
   last read went. A run error still shows on the line that opens it. */

export function StatusBar({
  run,
  cfg,
  over,
  recap,
  active,
  job,
  backfill,
}: {
  run: Awaited<ReturnType<typeof runState>>;
  cfg: Awaited<ReturnType<typeof getUrspSettings>>;
  over: boolean;
  recap: RecapResult | null;
  active: ActiveResult | null;
  job: JobState | null;
  backfill: BackfillState | null;
}) {
  const sheetDirect = !!recapServiceAccount();
  const who = (by: string) => by.replace(/^admin:/, "");
  return (
    <RunStatus
      on={run.on}
      text={
        run.on
          ? `từ ${short(run.at)} (${who(run.by)}) — chỉ xét row Recap / store mới từ lúc bấm Bắt đầu`
          : run.started_at
            ? `dừng lúc ${short(run.at)} (${who(run.by)}) — không đọc, không gửi, không theo dõi`
            : "chưa chạy lần nào — bấm Bắt đầu để chạy"
      }
      pills={
        <>
          <Pill tone={cfg.mode === "auto" ? "primary" : "muted"}>{cfg.mode === "auto" ? "Tự động gửi" : "Chờ duyệt rồi gửi"}</Pill>
          <Pill tone="primary">Ưu đãi {cfg.offer_days} ngày từ lúc gửi</Pill>
          <Pill tone={over ? "bad" : "muted"}>
            {over ? "Hết hạn chương trình" : "Gửi tới hết"} {cfg.campaign_end.split("-").reverse().join("/")}
          </Pill>
          <Pill tone="muted">
            {cfg.max_published_pages > 0 ? `≤ ${cfg.max_published_pages} page publish` : "Không giới hạn page publish"} · Shopify trả phí
          </Pill>
        </>
      }
      detailsLabel="Chi tiết lần chạy (Recap, Active)"
      detailsWarn={(job?.errors.length ?? 0) > 0 || !!active?.error}
      details={
        <>
        <p>
          <strong className="text-pf-text">Recap</strong>
          {!cfg.recap_enabled ? " — đang tắt" : ""}:{" "}
          {sheetDirect ? "đọc thẳng file Recap mỗi 5 phút" : "chờ n8n gửi row mới (POST /api/ursp/recap) — server chưa có quyền đọc sheet"} ·{" "}
          {recap
            ? `${short(recap.at)}: đọc ${recap.read} row, ${recap.added} mới, ${recap.responsive} vào danh sách, ${recap.targets} store${recap.cursor ? ` · tới dòng ${recap.cursor}` : ""}${recap.note ? ` · ${recap.note}` : ""}`
            : "chưa đọc"}{" "}
          ·{" "}
          <a href={RECAP_SHEET_URL} target="_blank" rel="noreferrer" className="text-pf-primary-hi hover:underline">
            Mở file Recap
          </a>
        </p>
        {sheetDirect && (
          <div className="grid gap-1 pl-4">
            <RecapBackfill defaultFrom={firstOfMonth()} />
            {backfill && (
              <p className={backfill.error ? "text-pf-warn" : ""}>
                {backfill.running
                  ? `Đang lấy row Recap từ ${backfill.from}${backfill.rows ? `: ${backfill.rows} row, ${backfill.stores} store…` : "…"}`
                  : backfill.error
                    ? `Lấy row Recap từ ${backfill.from} lỗi: ${backfill.error}`
                    : `Đã lấy row Recap từ ${backfill.from} (${short(backfill.at)}, ${backfill.by.replace(/^admin:/, "")}): ${backfill.rows} row, ${backfill.stores} store → ${backfill.result?.added ?? 0} row mới, ${backfill.result?.targets ?? 0} store vào danh sách${backfill.split ? ` · một nửa mỗi ngày: ${backfill.sent_half ?? 0} gửi (bản A), ${backfill.held_half ?? 0} giữ cho bản B` : ""}`}
              </p>
            )}
          </div>
        )}
        <p>
          <strong className="text-pf-text">Active</strong>
          {!cfg.active_enabled ? " — đang tắt" : ""}: quét AC2 mỗi giờ ·{" "}
          {active
            ? `${short(active.at)}: AC2 trả ${active.listed} store, ${active.active_today} hoạt động hôm nay${active.field ? ` (theo ${active.field})` : ""}, xét ${active.looked} store mới, ${active.targets} vào danh sách`
            : "chưa quét"}
          {active?.error && <span className="text-pf-warn"> · {active.error}</span>}
        </p>
        {active && active.listed > 0 && !active.field && (
          <p className="text-pf-warn">
            Không thấy trường thời gian hoạt động nào trong store của AC2 — sửa active_fields ở Cài đặt. AC2 có các trường: {active.keys.join(", ")}
          </p>
        )}
        {job && (
          <p>
            <strong className="text-pf-text">Lần chạy gần nhất</strong> {short(job.at)}: gửi {job.sent}, theo dõi {job.tracked} (còn {job.remaining} chờ)
            {job.errors.length > 0 && <span className="text-pf-warn"> · Lỗi: {job.errors.join("; ")}</span>}
          </p>
        )}
        </>
      }
    >
      {job && (
        <p>
          Lần chạy gần nhất {short(job.at)}: gửi {job.sent}, theo dõi {job.tracked} (còn {job.remaining} chờ)
          {job.errors.length > 0 && <span className="text-pf-warn"> · có lỗi — xem Chi tiết lần chạy</span>}
        </p>
      )}
    </RunStatus>
  );
}
