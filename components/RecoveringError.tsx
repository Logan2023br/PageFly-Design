"use client";

import { useEffect, useState } from "react";

/* ==========================================================================
   What shows when a page fails to load — almost always the minute a deploy
   lands: the server is restarting, or the browser still holds the old
   build's page and asks for files the new build no longer has.

   So it does not say "error" first. It spins and tries again by itself:
     - the old build's files are gone (a chunk failed to load): reload the page
     - anything else: retry the page after 2 s, 4 s, 6 s
   Up to MAX tries a page (counted in sessionStorage, reset after 2 minutes);
   only then does it say the page did not load, with Thử lại / Quay lại.

   Inline styles only: as global-error it replaces the root layout, so the
   app's CSS and fonts may not be there.
   ========================================================================== */

const MAX = 4;
const WINDOW_MS = 2 * 60_000;

const isChunkError = (e: unknown) => {
  const t = `${(e as { name?: string })?.name ?? ""} ${(e as { message?: string })?.message ?? ""}`;
  return /ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Failed to fetch|NetworkError|Importing a module script failed/i.test(t);
};

function tries(): { n: number; key: string } {
  const key = `pfd-recover:${typeof location === "undefined" ? "" : location.pathname}`;
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "null") as { n: number; at: number } | null;
    const n = raw && Date.now() - raw.at < WINDOW_MS ? raw.n : 0;
    return { n, key };
  } catch {
    return { n: 0, key };
  }
}

export function RecoveringError({ error, retry }: { error: unknown; retry?: () => void }) {
  /* where this page stands, read once: how many tries already in the last 2 minutes */
  const [state] = useState(() => {
    const { n } = tries();
    return n >= MAX ? { attempt: n, gaveUp: true } : { attempt: n + 1, gaveUp: false };
  });

  useEffect(() => {
    console.error(error);
    if (state.gaveUp) return;
    try {
      sessionStorage.setItem(tries().key, JSON.stringify({ n: state.attempt, at: Date.now() }));
    } catch {}
    const chunk = isChunkError(error) || !retry;
    const t = setTimeout(() => (chunk ? window.location.reload() : retry!()), chunk ? 1200 : state.attempt * 2000);
    return () => clearTimeout(t);
  }, [error, retry, state]);

  const vi = typeof location !== "undefined" && location.pathname.startsWith("/design");
  const gaveUp = state.gaveUp;
  const digest = (error as { digest?: string })?.digest;

  const again = () => {
    try {
      sessionStorage.removeItem(tries().key);
    } catch {}
    window.location.reload();
  };

  return (
    <div
      role={gaveUp ? "alert" : "status"}
      aria-live="polite"
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background: "radial-gradient(ellipse at top, #1d1240 0%, #0a0616 55%)",
        color: "#e7e4f5",
        fontFamily: "var(--font-body, ui-sans-serif, system-ui, sans-serif)",
      }}
    >
      <style>{`
        @keyframes pfd-spin { to { transform: rotate(360deg) } }
        @media (prefers-reduced-motion: reduce) { .pfd-spin { animation-duration: 3s !important } }
      `}</style>
      <div style={{ display: "grid", justifyItems: "center", gap: 18, textAlign: "center", maxWidth: 380 }}>
        <div style={{ position: "relative", width: 64, height: 64, display: "grid", placeItems: "center" }}>
          {!gaveUp && (
            <span
              className="pfd-spin"
              aria-hidden
              style={{
                position: "absolute",
                inset: 0,
                borderRadius: "50%",
                border: "3px solid rgba(154,107,255,0.18)",
                borderTopColor: "#9a6bff",
                animation: "pfd-spin 0.9s linear infinite",
              }}
            />
          )}
          <span
            aria-hidden
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: gaveUp ? "rgba(255,184,101,0.15)" : "linear-gradient(135deg, #6b2ff7, #9a6bff)",
              display: "grid",
              placeItems: "center",
              color: gaveUp ? "#ffb865" : "#fff",
              fontWeight: 700,
              fontSize: 15,
            }}
          >
            {gaveUp ? "!" : "P"}
          </span>
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <p style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "#fff", fontFamily: "var(--font-display, inherit)" }}>
            {gaveUp ? (vi ? "Chưa tải được trang" : "This page did not load") : vi ? "Đang tải lại…" : "Loading…"}
          </p>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "rgba(231,228,245,0.62)" }}>
            {gaveUp
              ? vi
                ? "Đã thử lại vài lần. Hệ thống có thể đang cập nhật — đợi một phút rồi bấm Thử lại."
                : "We tried a few times. The site may be updating — wait a minute, then try again."
              : vi
                ? `Hệ thống vừa cập nhật hoặc đang khởi động lại — tự thử lại (lần ${state.attempt}/${MAX}).`
                : `The site was just updated — trying again (${state.attempt}/${MAX}).`}
          </p>
        </div>

        {gaveUp && (
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={again}
              style={{ height: 38, padding: "0 18px", borderRadius: 10, border: 0, background: "#6b2ff7", color: "#fff", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
            >
              {vi ? "Thử lại" : "Try again"}
            </button>
            <button
              type="button"
              onClick={() => history.back()}
              style={{
                height: 38,
                padding: "0 18px",
                borderRadius: 10,
                border: "1px solid rgba(255,255,255,0.16)",
                background: "transparent",
                color: "#e7e4f5",
                fontWeight: 600,
                fontSize: 13.5,
                cursor: "pointer",
              }}
            >
              {vi ? "Quay lại" : "Go back"}
            </button>
          </div>
        )}
        {gaveUp && digest && (
          <p style={{ margin: 0, fontSize: 11, color: "rgba(231,228,245,0.38)", fontFamily: "var(--font-mono, ui-monospace, monospace)" }}>
            {vi ? "Mã lỗi" : "Error"} {digest}
          </p>
        )}
      </div>
    </div>
  );
}
