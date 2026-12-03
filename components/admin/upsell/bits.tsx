"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { STATUS_LABEL, fmtVN, statusTone, whatsappUrl } from "@/lib/upsell/format";
import { Icon } from "../../ui";
import { api } from "../collections/shared";

/* The small pieces every Upsell screen uses. */

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-pf-pill border px-2 py-0.5 text-[11px] font-semibold ${statusTone(status)}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function Pill({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "warn" | "ok" | "bad" | "primary" }) {
  const tones = {
    muted: "border-pf-border bg-pf-card-hi text-pf-muted",
    warn: "border-pf-warn/30 bg-pf-warn/10 text-pf-warn",
    ok: "border-pf-success/30 bg-pf-success/10 text-pf-success",
    bad: "border-pf-danger/30 bg-pf-danger/10 text-pf-danger",
    primary: "border-pf-primary-hi/30 bg-pf-primary/10 text-pf-primary-hi",
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-pf-pill border px-2 py-0.5 text-[11px] font-semibold ${tones}`}>{children}</span>;
}

/**
 * One admin action: POST, then re-read the server-rendered screen.
 * Returns [run, busy, error]. The error stays on screen until the next try —
 * a refusal (409: someone else already approved it) must be read, not
 * flashed.
 */
export function useAct(): [(url: string, body: unknown) => Promise<boolean>, boolean, string | null] {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const run = async (url: string, body: unknown) => {
    setBusy(true);
    setError(null);
    const r = await api(url, { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    startTransition(() => router.refresh());
    return true;
  };
  return [run, busy, error];
}

/**
 * The thumbnail when there is one; otherwise the page itself, live, scaled
 * down. The Builder may send no PNG and Playwright may not be installed, and
 * a grey box would make the reviewer open every lead to see anything.
 */
export function PageThumb({ designId, slot, version, label, height = 220 }: { designId: string; slot: number; version?: number; label: string; height?: number }) {
  const [failed, setFailed] = useState(false);
  const v = version ? `?v=${version}` : "";
  if (!failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/upsell/thumb/${designId}/${slot}${v}`}
        alt={label}
        onError={() => setFailed(true)}
        className="w-full rounded-pf-md border border-pf-border bg-white object-cover object-top"
        style={{ height }}
        loading="lazy"
      />
    );
  }
  const scale = 0.25;
  return (
    <div className="relative w-full overflow-hidden rounded-pf-md border border-pf-border bg-white" style={{ height }} aria-label={label}>
      <iframe
        src={`/upsell/preview/${designId}/${slot}${v}`}
        title={label}
        sandbox="allow-scripts"
        loading="lazy"
        tabIndex={-1}
        className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
        style={{ width: `${100 / scale}%`, height: height / scale, transform: `scale(${scale})` }}
      />
    </div>
  );
}

/**
 * The lead's Crisp conversation, in a new tab — or "—" without one. Only an
 * https link is drawn: the script writes ticket_link, and a stored
 * `javascript:` URL must never become something an admin clicks.
 */
export function CrispLink({ href, label = "Mở Crisp" }: { href: string | null | undefined; label?: string }) {
  if (!href || !/^https:\/\//i.test(href)) return <span className="text-pf-faint">—</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-pf-md border border-pf-border px-2.5 text-[12px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:bg-pf-card-hi hover:text-pf-text"
    >
      <Icon name="MessageSquare" size={13} />
      {label}
    </a>
  );
}

/** Copies text, with the old fallback where the clipboard API is missing. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    t.style.position = "fixed";
    t.style.opacity = "0";
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
}

/** A "Copy" button that says it worked. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
      className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-pf-md bg-pf-success/15 px-2.5 text-[12px] font-semibold text-pf-success transition-colors hover:bg-pf-success/25"
    >
      <Icon name={done ? "Check" : "Copy"} size={12} />
      {done ? "Đã copy" : label}
    </button>
  );
}

/** The store's phone: a click copies it (to paste into WhatsApp, a dialer or
    a note), with a WhatsApp link beside it when the number is written
    internationally (see whatsappUrl). Nothing at all without a phone. */
export function PhoneLine({ phone }: { phone: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  const p = String(phone ?? "").trim();
  if (!p) return null;
  const wa = whatsappUrl(p);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p);
    } catch {
      /* No clipboard API (an http origin, an old browser): the old way. */
      const t = document.createElement("textarea");
      t.value = p;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px]">
      <button
        type="button"
        onClick={() => void copy()}
        title="Bấm để copy số"
        className="inline-flex items-center gap-1 text-pf-muted transition-colors hover:text-pf-text"
      >
        <Icon name={copied ? "Check" : "Smartphone"} size={12} className={copied ? "text-pf-success" : undefined} />
        {p}
        {copied && <span className="font-semibold text-pf-success">Đã copy</span>}
      </button>
      {wa && (
        <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-pf-success hover:underline">
          <Icon name="MessageSquare" size={12} />
          WhatsApp
        </a>
      )}
    </span>
  );
}

/** The first message as WhatsApp text, editable here and copied with one
    press — and, when the phone is written internationally, opened straight
    into a WhatsApp chat with the text filled in. */
export function WhatsappMessage({ text: initial, phone, title = "Tin nhắn WhatsApp", rows }: { text: string; phone: string | null; title?: string; rows?: number }) {
  const [text, setText] = useState(initial);
  const [copied, setCopied] = useState(false);
  const wa = whatsappUrl(phone);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <section className="grid gap-2 rounded-pf-md border border-pf-success/25 bg-pf-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-pf-text">
          <Icon name="MessageSquare" size={14} className="text-pf-success" />
          {title}
        </h3>
        <div className="flex items-center gap-2">
          {wa && (
            <a
              href={`${wa}?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-pf-md border border-pf-border px-3 text-[12.5px] font-semibold text-pf-body transition-colors hover:border-pf-success/50 hover:text-pf-success"
            >
              Mở WhatsApp với tin này
            </a>
          )}
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex h-8 items-center gap-1.5 rounded-pf-md bg-pf-success/15 px-3 text-[12.5px] font-semibold text-pf-success transition-colors hover:bg-pf-success/25"
          >
            <Icon name={copied ? "Check" : "Copy"} size={13} />
            {copied ? "Đã copy" : "Copy nội dung"}
          </button>
        </div>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Nội dung tin WhatsApp"
        rows={rows}
        className={`${rows ? "" : "min-h-[260px] "}w-full rounded-pf-md border border-pf-border bg-pf-bg-deep p-3 text-[13px] leading-relaxed text-pf-body outline-none focus:border-pf-primary-hi`}
      />
      <p className="text-[11.5px] text-pf-faint">Không có ký tự ** như trên Crisp; link ghi đầy đủ để WhatsApp tự bấm được. Sửa ở đây chỉ đổi bản để copy, không lưu.</p>
    </section>
  );
}

/** The WhatsApp mark, three ways:
    - undecided: two buttons, "Đánh dấu đã gửi" and "Không dùng WhatsApp";
    - "Đã gửi WhatsApp" or "Không dùng WhatsApp": a badge with who and when —
      press the badge to go back to undecided.
    The message itself goes from someone's phone; this only records it. */
export function WhatsappMark({
  leadId,
  url,
  sentAt,
  sentBy,
  skippedAt,
  skippedBy,
}: {
  /** a BPU lead; or `url`, any route that takes {action: "whatsapp", state} */
  leadId?: string;
  url?: string;
  sentAt: string | null;
  sentBy: string | null;
  skippedAt: string | null;
  skippedBy: string | null;
}) {
  const [run, busy, error] = useAct();
  const set = (state: "sent" | "skipped" | "none") => run(url ?? `/api/admin/upsell/leads/${leadId}`, { action: "whatsapp", state });
  const who = (at: string | null, by: string | null) => `${fmtVN(at)}${by ? ` · ${by.replace(/^admin:/, "")}` : ""}`;
  const button =
    "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-pf-md border px-2.5 text-[12px] font-semibold transition-colors disabled:opacity-50";

  if (sentAt || skippedAt) {
    const sent = Boolean(sentAt);
    return (
      <div className="grid justify-items-start gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => void set("none")}
          title="Bấm để bỏ đánh dấu"
          className={`${button} ${
            sent
              ? "border-pf-success/30 bg-pf-success/10 text-pf-success hover:bg-pf-success/20"
              : "border-pf-danger/30 bg-pf-danger/10 text-pf-danger hover:bg-pf-danger/20"
          }`}
        >
          <Icon name={sent ? "Check" : "X"} size={12} />
          {sent ? "Đã gửi WhatsApp" : "Không dùng WhatsApp"}
        </button>
        <span className="whitespace-nowrap text-[11px] text-pf-faint">{sent ? who(sentAt, sentBy) : who(skippedAt, skippedBy)}</span>
        <ErrorLine error={error} />
      </div>
    );
  }
  return (
    <div className="grid justify-items-start gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => void set("sent")}
        className={`${button} border-pf-border text-pf-body hover:border-pf-success/50 hover:text-pf-success`}
      >
        <Icon name="MessageSquare" size={13} />
        Đánh dấu đã gửi
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void set("skipped")}
        className={`${button} border-pf-border text-pf-faint hover:border-pf-border-hi hover:text-pf-text`}
      >
        <Icon name="X" size={13} />
        Không dùng WhatsApp
      </button>
      <ErrorLine error={error} />
    </div>
  );
}

/* Đã submit / Chưa submit on an upgraded lead. Undecided: both buttons.
   Decided: only the one chosen — pressing it again takes the mark back and
   both buttons return. */
export function SubmitMark({
  leadId,
  state,
  at,
  by,
}: {
  leadId: string;
  state: "submitted" | "not_submitted" | null;
  at: string | null;
  by: string | null;
}) {
  const [run, busy, error] = useAct();
  const set = (next: "submitted" | "not_submitted" | "none") => run(`/api/admin/upsell/leads/${leadId}`, { action: "submit", state: next });
  const button =
    "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-pf-md border px-2.5 text-[12px] font-semibold transition-colors disabled:opacity-50";
  if (state) {
    const yes = state === "submitted";
    return (
      <div className="grid justify-items-start gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => void set("none")}
          title="Bấm để bỏ đánh dấu"
          className={`${button} ${
            yes
              ? "border-pf-success/30 bg-pf-success/10 text-pf-success hover:bg-pf-success/20"
              : "border-pf-warn/30 bg-pf-warn/10 text-pf-warn hover:bg-pf-warn/20"
          }`}
        >
          <Icon name={yes ? "Check" : "X"} size={12} />
          {yes ? "Đã submit" : "Chưa submit"}
        </button>
        <span className="whitespace-nowrap text-[11px] text-pf-faint">
          {fmtVN(at)}
          {by ? ` · ${by.replace(/^admin:/, "")}` : ""}
        </span>
        <ErrorLine error={error} />
      </div>
    );
  }
  return (
    <div className="grid justify-items-start gap-1.5">
      <button type="button" disabled={busy} onClick={() => void set("submitted")} className={`${button} border-pf-border text-pf-body hover:border-pf-success/50 hover:text-pf-success`}>
        <Icon name="Check" size={12} />
        Đã submit
      </button>
      <button type="button" disabled={busy} onClick={() => void set("not_submitted")} className={`${button} border-pf-border text-pf-faint hover:border-pf-warn/50 hover:text-pf-warn`}>
        <Icon name="X" size={12} />
        Chưa submit
      </button>
      <ErrorLine error={error} />
    </div>
  );
}

export function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return <p className="text-[12.5px] font-medium text-pf-danger">{error}</p>;
}
