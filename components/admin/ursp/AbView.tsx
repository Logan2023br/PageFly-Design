import { CrispLink, Pill } from "@/components/admin/upsell/bits";
import { Pager } from "@/components/admin/section/Section";
import { SourceCell, StoreCell } from "./Cases";
import { AbStop, ReleaseB } from "./Controls";
import { SEG_TONE } from "./shared";
import { abPick, abVerdict, type AbArm, type AbSegmentRow, type listTargets } from "@/lib/ursp/queries";
import { SEGMENTS, type UrspTarget } from "@/lib/ursp/types";

/* ==========================================================================
   Upsell Responsive — A/B test: the two messages side by side, how each did
   (overall and per segment), and the stores still held for B. B won; the
   tab stays as the record of the test.
   ========================================================================== */

/** **bold** as Crisp shows it — for reading the two messages side by side. */
function Bolded({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={i} className="text-pf-text">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

const rateOf = (n: number, of: number) => (of ? (n / of) * 100 : null);

export function AbView({
  arms,
  bySeg,
  held,
  heldHref,
  auto,
  mode,
  stopped,
  messages,
}: {
  arms: Record<"A" | "B", AbArm>;
  bySeg: AbSegmentRow[];
  held: Awaited<ReturnType<typeof listTargets>>;
  heldHref: (p: number) => string;
  auto: boolean;
  mode: "split" | "A" | "B";
  stopped: { at: string; by: string | null } | null;
  messages: { A: string; B: string; fA: string; fB: string };
}) {
  const { A, B } = arms;
  const bWaiting = B.sent === 0;
  /* each metric: its count per arm, and what it is a share of */
  const rows: { label: string; key: keyof AbArm; of: (a: AbArm) => number; test?: boolean }[] = [
    { label: "Đã gửi", key: "sent", of: () => 0 },
    { label: "Đã xem", key: "read", of: (a) => a.sent, test: true },
    { label: "Phản hồi", key: "replied", of: (a) => a.sent, test: true },
    { label: "Đồng ý", key: "agree", of: (a) => a.sent, test: true },
    { label: "Từ chối", key: "decline", of: (a) => a.sent },
    { label: "Đã nhắc lại", key: "followup_sent", of: (a) => a.sent },
    { label: "Phản hồi sau nhắc lại", key: "replied_after_followup", of: (a) => a.followup_sent },
    { label: "Đã xử lý xong", key: "done", of: (a) => a.sent },
    { label: "Nâng cấp", key: "upgraded", of: (a) => a.sent, test: true },
    { label: "Review 5★", key: "reviewed", of: (a) => a.sent },
    { label: "Hài lòng", key: "happy", of: (a) => a.happy + a.neutral + a.unhappy },
  ];
  const main = abVerdict(A.replied, A.sent, B.replied, B.sent);
  const verdict = bWaiting
    ? "Bản B chưa gửi — chưa so sánh được."
    : main.diff === null
      ? "Chưa có dữ liệu."
      : main.p !== null && main.p < 0.05
        ? `${main.diff > 0 ? "Bản B" : "Bản A"} hơn rõ về phản hồi (${main.diff > 0 ? "+" : ""}${main.diff} điểm %, p = ${main.p}) — đủ tin cậy.`
        : `Chênh lệch phản hồi ${main.diff > 0 ? "+" : ""}${main.diff} điểm % (B so với A) — chưa đủ chắc chắn${main.p !== null ? ` (p = ${main.p})` : ""}${main.needed ? `, cần khoảng ${main.needed} store mỗi bản để kết luận` : ""}.`;

  return (
    <div className="grid gap-4">
      <section className="grid gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h3 className="text-[14px] font-semibold text-pf-text">A/B test mẫu tin</h3>
            <p className="text-[12.5px] text-pf-muted">
              Bản A: mẫu hiện tại — mọi store đã nhận nó, cả Recap lẫn Active · Bản B: mẫu mới (mở bằng câu hỏi, ngắn, 1 việc cần làm).
            </p>
            <p className="text-[12.5px] text-pf-muted">
              Store mới:{" "}
              {mode === "split"
                ? "vào bản đang ít store hơn trong cùng phân khúc — B được bù cho bằng A trước, rồi hai bản chia đều; cả 2 bản đều có Recap và Active."
                : `nhận bản ${mode} — A/B test đã dừng.`}
            </p>
          </div>
          <ReleaseB held={mode === "A" ? A.held : B.held} auto={auto} variant={mode === "A" ? "A" : "B"} />
        </div>
        <AbStop mode={mode} pick={abPick(A, B)} stopped={stopped} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "Bản A — đã gửi", n: A.sent, note: A.queued ? `${A.queued} đang chờ gửi` : "" },
            { label: "Bản B — đã gửi", n: B.sent, note: B.held ? `${B.held} đang giữ, chưa gửi` : B.queued ? `${B.queued} đang chờ gửi` : "" },
            { label: "Phản hồi A", n: A.replied, note: A.sent ? `${(rateOf(A.replied, A.sent) ?? 0).toFixed(1)}%` : "—" },
            { label: "Phản hồi B", n: B.replied, note: B.sent ? `${(rateOf(B.replied, B.sent) ?? 0).toFixed(1)}%` : "chưa gửi" },
          ].map((t) => (
            <div key={t.label} className="grid gap-0.5 rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2">
              <span className="text-[11.5px] text-pf-faint">{t.label}</span>
              <span className="font-mono text-[22px] font-medium leading-tight tracking-[-0.03em] tabular-nums text-pf-text">{t.n}</span>
              <span className="text-[11px] text-pf-muted">{t.note}</span>
            </div>
          ))}
        </div>
        <p className={`rounded-pf-md border px-3 py-2 text-[13px] ${main.p !== null && main.p < 0.05 ? "border-pf-success/40 bg-pf-success/10 text-pf-success" : "border-pf-border bg-pf-bg-deep text-pf-body"}`}>
          <strong>Kết luận:</strong> {verdict}
        </p>
      </section>

      <section className="grid gap-2 rounded-pf-card border border-pf-border bg-pf-card p-4">
        <h3 className="text-[13px] font-semibold text-pf-text">So sánh từng chỉ số</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="text-[11px] uppercase tracking-[0.06em] text-pf-faint">
              <tr>
                <th className="py-1.5 pr-3 font-semibold">Chỉ số</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Bản A</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Bản B</th>
                <th className="py-1.5 pr-3 text-right font-semibold">B so với A</th>
                <th className="py-1.5 pr-3 font-semibold">Độ tin cậy</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const a = A[r.key] as number;
                const b = B[r.key] as number;
                const ra = rateOf(a, r.of(A));
                const rb = rateOf(b, r.of(B));
                const d = ra !== null && rb !== null && !bWaiting ? Math.round((rb - ra) * 10) / 10 : null;
                const v = r.test && !bWaiting ? abVerdict(a, A.sent, b, B.sent) : null;
                const worse = r.key === "decline";
                return (
                  <tr key={r.key} className="border-t border-pf-border">
                    <td className="py-1.5 pr-3 text-pf-text">{r.label}</td>
                    <td className="py-1.5 pr-3 text-right">
                      <span className="text-pf-text">{a}</span> {ra !== null && <span className="text-[11px] text-pf-faint">{ra.toFixed(1)}%</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {bWaiting && r.key !== "sent" ? (
                        <span className="text-pf-faint">—</span>
                      ) : (
                        <>
                          <span className="text-pf-text">{b}</span> {rb !== null && <span className="text-[11px] text-pf-faint">{rb.toFixed(1)}%</span>}
                        </>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {d === null || d === 0 ? (
                        <span className="text-pf-faint">{d === 0 ? "=" : "—"}</span>
                      ) : (
                        <span className={(d > 0) !== worse ? "font-semibold text-pf-success" : "font-semibold text-pf-danger"}>
                          {d > 0 ? "▲ +" : "▼ "}
                          {d} điểm
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-[11.5px]">
                      {v && v.p !== null ? (
                        v.p < 0.05 ? (
                          <span className="text-pf-success">Chắc chắn (p = {v.p})</span>
                        ) : (
                          <span className="text-pf-muted">
                            Chưa chắc (p = {v.p}){v.needed ? ` · cần ~${v.needed}/bản` : ""}
                          </span>
                        )
                      ) : (
                        <span className="text-pf-faint">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-pf-border">
                <td className="py-1.5 pr-3 text-pf-text">Thời gian tới khi reply (TB)</td>
                <td className="py-1.5 pr-3 text-right text-pf-text">{A.reply_hours !== null ? `${A.reply_hours} giờ` : "—"}</td>
                <td className="py-1.5 pr-3 text-right text-pf-text">{B.reply_hours !== null ? `${B.reply_hours} giờ` : "—"}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-[11.5px] text-pf-faint">
          Tỷ lệ tính trên số tin đã gửi của từng bản. &quot;Chắc chắn&quot;: kiểm định 2 tỷ lệ, p &lt; 0.05 — chênh lệch nhiều khả năng do mẫu tin, không phải ngẫu nhiên.
        </p>
      </section>

      <section className="grid gap-2 rounded-pf-card border border-pf-border bg-pf-card p-4">
        <h3 className="text-[13px] font-semibold text-pf-text">Theo phân khúc</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="text-[11px] uppercase tracking-[0.06em] text-pf-faint">
              <tr>
                {["Phân khúc", "Bản", "Đã gửi", "Chờ gửi", "Đang giữ", "Đã xem", "Phản hồi", "Đồng ý"].map((h, i) => (
                  <th key={h} className={`py-1.5 pr-3 font-semibold ${i > 1 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(["recap", "active"] as const).flatMap((seg) =>
                (["A", "B"] as const).map((v) => {
                  const r = bySeg.find((x) => x.segment === seg && x.variant === v);
                  const pctOf = (n: number) => (r?.sent ? <span className="text-[11px] text-pf-faint"> {((n / r.sent) * 100).toFixed(1)}%</span> : null);
                  return (
                    <tr key={`${seg}${v}`} className="border-t border-pf-border">
                      <td className="py-1.5 pr-3">
                        <Pill tone={SEG_TONE[seg]}>{SEGMENTS[seg].label}</Pill>
                      </td>
                      <td className="py-1.5 pr-3">
                        <Pill tone={v === "B" ? "ok" : "primary"}>Bản {v}</Pill>
                      </td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">{r?.sent ?? 0}</td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">{r?.queued ?? 0}</td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">{r?.held ?? 0}</td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">
                        {r?.read ?? 0}
                        {pctOf(r?.read ?? 0)}
                      </td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">
                        {r?.replied ?? 0}
                        {pctOf(r?.replied ?? 0)}
                      </td>
                      <td className="py-1.5 pr-3 text-right text-pf-text">
                        {r?.agree ?? 0}
                        {pctOf(r?.agree ?? 0)}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
        <p className="text-[11.5px] text-pf-faint">
          Recap nhận tin ngay trong ticket support, Active nhận qua hội thoại cũ hoặc email — tỷ lệ tự nhiên khác nhau, nên so A với B trong cùng một phân khúc là chính xác nhất.
        </p>
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        {(["A", "B"] as const).map((v) => (
          <div key={v} className="grid content-start gap-2 rounded-pf-card border border-pf-border bg-pf-card p-4">
            <div className="flex items-center gap-2">
              <span className="shrink-0 whitespace-nowrap">
                <Pill tone={v === "B" ? "ok" : "primary"}>Bản {v}</Pill>
              </span>
              <span className="text-[12px] text-pf-muted">{v === "A" ? "Mẫu hiện tại" : "Mẫu mới — sửa ở Cài đặt (recap_template_b, active_template_b, followup_template_b)"}</span>
            </div>
            <div className="whitespace-pre-wrap rounded-pf-md border border-pf-border bg-pf-bg-deep p-3 text-[12.5px] leading-relaxed text-pf-body">
              <Bolded text={v === "A" ? messages.A : messages.B} />
            </div>
            <details className="text-[12px]">
              <summary className="cursor-pointer text-pf-muted hover:text-pf-text">Tin nhắc lại (xem mà 24 giờ chưa reply)</summary>
              <div className="mt-2 whitespace-pre-wrap rounded-pf-md border border-pf-border bg-pf-bg-deep p-3 text-[12.5px] leading-relaxed text-pf-body">
                <Bolded text={v === "A" ? messages.fA : messages.fB} />
              </div>
            </details>
          </div>
        ))}
      </section>

      <section className="grid gap-2">
        <h3 className="text-[13px] font-semibold text-pf-text">Store đang giữ cho bản B ({held.total}) — chưa gửi gì</h3>
        <Pager list={held} href={heldHref} />
        <HeldTable rows={held.rows} />
      </section>
    </div>
  );
}

/** The held stores: who they are and why they came — no action, the button above sends them all. */
function HeldTable({ rows }: { rows: UrspTarget[] }) {
  const TH = "px-3 py-2 font-semibold";
  const TD = "px-3 py-2 align-top";
  return (
    <div className="overflow-x-auto rounded-pf-card border border-pf-border">
      <table className="w-full text-left text-[12.5px]">
        <thead className="bg-pf-card-hi text-[11px] uppercase tracking-[0.06em] text-pf-faint">
          <tr>
            <th className={TH}>Store</th>
            <th className={TH}>Phân khúc · nguồn</th>
            <th className={TH}>Ticket</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-pf-border">
              <td className={TD}>
                <StoreCell t={t} />
              </td>
              <td className={`${TD} max-w-[320px]`}>
                <SourceCell t={t} />
              </td>
              <td className={TD}>
                <CrispLink href={t.ticket_link} label="Mở ticket" />
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={3} className="px-3 py-8 text-center text-pf-faint">
                Không có store nào đang giữ.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
