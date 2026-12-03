"use client";

import { Button } from "../../ui";
import { ErrorLine, useAct } from "../upsell/bits";

/* The buttons every workflow with a start / pause shares. `url` is the
   workflow's run route ({action: start | pause | run}); the mode switch posts
   {mode} to its settings route. */

/** Bắt đầu / Tạm dừng, and Cập nhật ngay while it runs. */
export function RunButtons({ url, on }: { url: string; on: boolean }) {
  const [run, busy, error] = useAct();
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {on ? (
          <Button size="sm" variant="ghost" icon="Pause" disabled={busy} onClick={() => void run(url, { action: "pause" })}>
            Tạm dừng
          </Button>
        ) : (
          <Button size="sm" icon="Play" disabled={busy} onClick={() => void run(url, { action: "start" })}>
            Bắt đầu
          </Button>
        )}
        {on && (
          <Button size="sm" icon="RefreshCw" disabled={busy} onClick={() => void run(url, { action: "run" })}>
            {busy ? "Đang chạy…" : "Cập nhật ngay"}
          </Button>
        )}
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

export type SendMode = { id: "manual" | "auto"; label: string; hint: string };

/** Chờ duyệt / Tự động gửi — the `mode` setting. */
export function SendModeSwitch({ url, mode, modes, fallback = "manual", note }: { url: string; mode: string; modes: readonly SendMode[]; fallback?: "manual" | "auto"; note?: string }) {
  const [run, busy, error] = useAct();
  const current = modes.find((m) => m.id === mode) ?? modes.find((m) => m.id === fallback) ?? modes[0];
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Chế độ gửi" className="flex gap-1 rounded-xl border border-pf-border bg-pf-bg-deep p-1">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={current.id === m.id}
              disabled={busy}
              onClick={() => current.id !== m.id && void run(url, { mode: m.id })}
              className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                current.id === m.id ? (m.id === "auto" ? "bg-pf-warn text-black" : "bg-pf-primary text-white") : "text-pf-muted hover:text-pf-text"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="text-[12px] text-pf-muted">{current.hint}</span>
      </div>
      {note && <p className="text-[11.5px] text-pf-faint">{note}</p>}
      <ErrorLine error={error} />
    </div>
  );
}
