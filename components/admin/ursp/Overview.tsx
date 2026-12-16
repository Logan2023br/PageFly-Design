import Link from "next/link";
import { Pill } from "@/components/admin/upsell/bits";
import { FunnelTiles, HowItWorks, Panel, pct, type Tile } from "@/components/admin/section/Section";
import { HREF, SEG_TONE, short } from "./shared";
import type { SegmentStats, byDay, recentRecapRows } from "@/lib/ursp/queries";
import { SEGMENTS, SKIP_REASONS, type Segment } from "@/lib/ursp/types";

/* ==========================================================================
   Upsell Responsive — Tổng quan: the results of both segments together,
   each segment's funnel and why stores were left out, day by day, and how
   it works.
   ========================================================================== */

/** The goal: of the stores the team handled, how many upgraded, reviewed, and how they felt. */
export function AfterDone({ s, sentA, sentB }: { s: SegmentStats[]; sentA: number; sentB: number }) {
  const sum = (k: keyof SegmentStats) => s.reduce((a, x) => a + (x[k] as number), 0);
  const sent = sum("sent");
  const done = sum("done");
  const moods = sum("happy") + sum("neutral") + sum("unhappy");
  const tiles: Tile[] = [
    { key: "sent", label: "Đã gửi", n: sent, note: `bản A ${sentA} · bản B ${sentB} · ${pct(sum("read"), sent)} đã xem · ${sum("followup_sent")} đã nhắc lại`, href: `${HREF}?tab=sent` },
    { key: "replied", label: "Phản hồi", n: sum("replied"), note: `${pct(sum("replied"), sent)} đã gửi` },
    { key: "agree", label: "Đồng ý", n: sum("agree"), note: `${pct(sum("agree"), sum("replied"))} người phản hồi`, href: `${HREF}?tab=agreed` },
    { key: "done", label: "Đã xử lý xong", n: done, note: `${sum("working")} đang xử lý · ${sum("done_open")} phản hồi chưa xử lý`, href: `${HREF}?tab=done` },
    {
      key: "upgraded",
      label: "Nâng cấp",
      n: sum("upgraded"),
      note: `chỉ khách đã chấp nhận sửa · ${pct(sum("upgraded"), sum("agree"))} khách đồng ý · ${sum("upgraded_after_done")} sau xử lý xong (+$${Math.round(sum("mrr"))})`,
      href: `${HREF}?tab=upgraded`,
    },
    { key: "reviewed", label: "Review sau xử lý", n: sum("reviewed_after_done"), note: `${pct(sum("reviewed_after_done"), done)} đã xử lý · tổng ${sum("reviewed")}` },
    { key: "happy", label: "Hài lòng", n: sum("happy"), note: `${pct(sum("happy"), moods)} · ${sum("neutral")} bình thường · ${sum("unhappy")} không` },
  ];
  return <FunnelTiles title="Kết quả chung (cả 2 phân khúc)" tiles={tiles} />;
}

function Bar({ n, of, tone = "bg-pf-primary" }: { n: number; of: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-pf-card-hi">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${of ? Math.min(100, (n / of) * 100) : 0}%` }} />
    </div>
  );
}

export function SegmentPanel({ seg, s, href }: { seg: Segment; s: SegmentStats; href: (p: Record<string, string | undefined>) => string }) {
  const funnel: { label: string; n: number; tab?: string; extra?: Record<string, string> }[] = [
    { label: "Đã xem", n: s.read },
    { label: "Đã nhắc lại (xem mà chưa reply)", n: s.followup_sent },
    { label: "Phản hồi", n: s.replied },
    { label: "Phản hồi sau nhắc lại", n: s.replied_after_followup },
    { label: "Đồng ý", n: s.agree, tab: "agreed" },
    { label: "Từ chối", n: s.decline, tab: "dismissed", extra: { intent: "decline" } },
    { label: "Đã xử lý xong", n: s.done, tab: "done" },
    { label: "Nâng cấp", n: s.upgraded },
    { label: "Review 5★", n: s.reviewed },
    { label: "Gỡ app", n: s.uninstalled },
  ];
  const moods = s.happy + s.neutral + s.unhappy;
  return (
    <section className="grid content-start gap-4 rounded-pf-card border border-pf-border bg-pf-card p-4">
      <header className="grid gap-0.5">
        <div className="flex items-center gap-2">
          <Pill tone={SEG_TONE[seg]}>Phân khúc {SEGMENTS[seg].label}</Pill>
        </div>
        <p className="text-[12px] text-pf-muted">{SEGMENTS[seg].hint}</p>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          seg === "recap"
            ? { label: "Khách từ Recap", n: s.found, note: `${s.rows} row Recap mới · ${s.responsive} vào danh sách` }
            : { label: "Store được xét", n: s.found, note: "hoạt động hôm nay (AC2)" },
          { label: "Bị loại", n: s.skipped, note: `${pct(s.skipped, s.found)}${s.held ? ` · ${s.held} giữ cho bản B` : ""}`, href: href({ tab: "skipped", seg }) },
          { label: "Đã gửi", n: s.sent, note: pct(s.sent, s.found), href: href({ tab: "sent", seg }) },
          {
            label: "Chờ gửi",
            n: s.queued + s.failed + s.followup_queued,
            note: `${s.followup_queued ? `${s.followup_queued} tin nhắc lại · ` : ""}${s.failed ? `${s.failed} lỗi gửi` : "chờ duyệt / chờ giờ"}`,
            href: href({ tab: "queue", seg }),
          },
        ].map((t) => {
          const inner = (
            <>
              <span className="text-[11.5px] text-pf-faint">{t.label}</span>
              <span className="font-mono text-[22px] font-medium leading-tight tracking-[-0.03em] tabular-nums text-pf-text">{t.n}</span>
              <span className="text-[11px] text-pf-muted">{t.note}</span>
            </>
          );
          const cls = "grid gap-0.5 rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2";
          return "href" in t && t.href ? (
            <Link key={t.label} href={t.href} className={`${cls} transition-colors hover:border-pf-primary`}>
              {inner}
            </Link>
          ) : (
            <div key={t.label} className={cls}>
              {inner}
            </div>
          );
        })}
      </div>

      <div className="grid gap-2">
        <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-pf-faint">Lý do bị loại</h4>
        {s.reasons.length === 0 ? (
          <p className="text-[12px] text-pf-faint">Chưa có store nào bị loại.</p>
        ) : (
          s.reasons.map((r) => (
            <Link key={r.code} href={href({ tab: "skipped", seg, reason: r.code })} className="grid gap-1 hover:text-pf-text">
              <span className="flex justify-between gap-3 text-[12.5px]">
                <span className="text-pf-body">{SKIP_REASONS[r.code as keyof typeof SKIP_REASONS] ?? r.code}</span>
                <span className="whitespace-nowrap text-pf-text">
                  {r.n} <span className="text-[11px] text-pf-faint">{pct(r.n, s.skipped)}</span>
                </span>
              </span>
              <Bar n={r.n} of={s.skipped} tone="bg-pf-warn" />
            </Link>
          ))
        )}
      </div>

      <div className="grid gap-2">
        <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-pf-faint">Sau khi gửi ({s.sent})</h4>
        {funnel.map((x) => {
          const row = (
            <>
              <span className="flex justify-between gap-3 text-[12.5px]">
                <span className="text-pf-body">{x.label}</span>
                <span className="whitespace-nowrap text-pf-text">
                  {x.n} <span className="text-[11px] text-pf-faint">{pct(x.n, s.sent)}</span>
                </span>
              </span>
              <Bar n={x.n} of={s.sent} tone={x.label === "Gỡ app" || x.label === "Từ chối" ? "bg-pf-danger" : "bg-pf-primary"} />
            </>
          );
          return x.tab ? (
            <Link key={x.label} href={href({ tab: x.tab, seg, ...x.extra })} className="grid gap-1">
              {row}
            </Link>
          ) : (
            <div key={x.label} className="grid gap-1">
              {row}
            </div>
          );
        })}
      </div>

      <div className="grid gap-2">
        <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-pf-faint">Sau khi xử lý xong ({s.done})</h4>
        <div className="grid grid-cols-3 gap-2 text-[12.5px]">
          <div className="rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2">
            <div className="text-[11px] text-pf-faint">Nâng cấp</div>
            <div className="text-[18px] font-semibold text-pf-text">{s.upgraded_after_done}</div>
            <div className="text-[11px] text-pf-muted">{pct(s.upgraded_after_done, s.done)}</div>
          </div>
          <div className="rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2">
            <div className="text-[11px] text-pf-faint">Review 5★</div>
            <div className="text-[18px] font-semibold text-pf-text">{s.reviewed_after_done}</div>
            <div className="text-[11px] text-pf-muted">{pct(s.reviewed_after_done, s.done)}</div>
          </div>
          <div className="rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2">
            <div className="text-[11px] text-pf-faint">Hài lòng</div>
            <div className="text-[18px] font-semibold text-pf-text">{pct(s.happy, moods)}</div>
            <div className="text-[11px] text-pf-muted">
              {s.happy} 🙂 · {s.neutral} 😐 · {s.unhappy} 🙁
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Days({ rows }: { rows: Awaited<ReturnType<typeof byDay>> }) {
  return (
    <Panel title="Theo ngày (14 ngày, theo ngày tìm thấy store)">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12.5px]">
          <thead className="text-[11px] uppercase tracking-[0.06em] text-pf-faint">
            <tr>
              {["Ngày", "Phân khúc", "Tìm thấy", "Bị loại", "Đã gửi", "Phản hồi", "Đồng ý", "Đã xử lý"].map((h, i) => (
                <th key={h} className={`py-1.5 pr-3 font-semibold ${i > 1 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.day}-${r.segment}`} className="border-t border-pf-border">
                <td className="py-1.5 pr-3 text-pf-text">{r.day.split("-").reverse().join("/")}</td>
                <td className="py-1.5 pr-3">
                  <Pill tone={SEG_TONE[r.segment]}>{SEGMENTS[r.segment].label}</Pill>
                </td>
                {[r.found, r.skipped, r.sent, r.replied, r.agree, r.done].map((n, i) => (
                  <td key={i} className="py-1.5 pr-3 text-right text-pf-text">
                    {n}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={8} className="py-3 text-center text-pf-faint">
                  Chưa có dữ liệu.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function RecentRecap({ rows }: { rows: Awaited<ReturnType<typeof recentRecapRows>> }) {
  return (
    <HowItWorks title={`Cách hoạt động · row Recap mới đọc gần đây (${rows.length})`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12px]">
          <thead className="text-[11px] uppercase tracking-[0.06em] text-pf-faint">
            <tr>
              <th className="py-1 pr-3">Dòng</th>
              <th className="py-1 pr-3">Recap lúc</th>
              <th className="py-1 pr-3">Store</th>
              <th className="py-1 pr-3">category_issue</th>
              <th className="py-1 pr-3">Resolution</th>
              <th className="py-1 pr-3">Vào danh sách?</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row_key} className="border-t border-pf-border">
                <td className="py-1 pr-3 text-pf-faint">{r.sheet_row ?? "—"}</td>
                <td className="py-1 pr-3">{short(r.recap_at)}</td>
                <td className="py-1 pr-3">{r.store_domain ?? "—"}</td>
                <td className="py-1 pr-3">{r.category_issue ?? "—"}</td>
                <td className="py-1 pr-3">{r.resolution ?? "—"}</td>
                <td className="py-1 pr-3">{r.responsive ? <Pill tone="ok">Có{r.target_id ? "" : " · trùng store"}</Pill> : <span className="text-pf-faint">Không</span>}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="py-3 text-center text-pf-faint">
                  Chưa đọc row mới nào.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-4 grid gap-2">
        <p>
          <strong className="text-pf-text">Recap:</strong> mọi row mới của tab Recap v11 (từ lúc bấm Bắt đầu), không cần category responsive (bật lại ở Cài
          đặt: recap_only_responsive = 1, Haiku kiểm tra). Resolution là &quot;Đợi TS check&quot; / &quot;Hết ca chưa giải quyết&quot; thì bỏ qua. Store vẫn phải đủ
          điều kiện như dưới.
        </p>
        <p>
          <strong className="text-pf-text">Active:</strong> mỗi giờ đọc danh sách store của AC2, lấy store hoạt động trong hôm nay (giờ VN).
        </p>
        <p>
          <strong className="text-pf-text">Gửi:</strong> tin mời luôn mở một hội thoại Crisp mới (tới khách qua email), kèm note nội bộ, rồi resolved — không
          gửi vào ticket support hay hội thoại khách đã có (các hội thoại đó vẫn hiện ở từng store). Tin nhắc lại và tin xin review đi tiếp trong hội thoại mới này.
        </p>
        <p>
          <strong className="text-pf-text">Cả hai:</strong> Shopify trả phí (không dev / partner / trial), không quá max_published_pages page publish (0 = không giới hạn, mặc định từ 16/12), chưa gỡ app, mỗi
          store chỉ nhận 1 tin mời. Khách đã xem mà sau followup_after_hours giờ (mặc định 24) chưa trả lời: 1 tin nhắc lại — miễn phí, chỉ trong tháng 11. Khách reply: note mention Logan trên ticket, Haiku đọc ý (đồng ý / từ chối / hỏi thêm) và mức hài lòng. Sau đó theo dõi nâng cấp (AC2)
          và review 5★ (app_review trên Crisp) — so với lúc bấm Đã xử lý xong.
        </p>
        <p>
          Server đọc file Recap bằng service account (URSP_SHEET_SA_JSON trong .env của VPS, share file cho email của nó quyền Viewer). Không có thì n8n gửi row mới vào{" "}
          <code>POST /api/ursp/recap</code> kèm header <code>X-API-Key</code> (key của upsell API).
        </p>
      </div>
    </HowItWorks>
  );
}
