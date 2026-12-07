"use client";

import { useEffect, useRef } from "react";

/* ==========================================================================
   The Cloudflare Turnstile widget on the download form.

   The site key is public by design (it is in every page that shows the
   widget), so it lives here; NEXT_PUBLIC_TURNSTILE_SITE_KEY overrides it at
   build time, and an empty override turns the widget off. The secret that
   checks the token is the server's alone — lib/turnstile.ts.

   "interaction-only": most visitors see nothing at all; a box appears only
   when Cloudflare wants a click. The token arrives a moment after the form
   opens and is handed up through onToken; a used or expired one is cleared
   with reset().
   ========================================================================== */

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "0x4AAAAAAGjts1rcaAoqtQnG";

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    s.onerror = () => {
      loading = null;
      reject(new Error("turnstile blocked"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile({
  onToken,
  onFail,
  onInteractive,
  resetKey,
}: {
  onToken: (token: string | null) => void;
  /** Cloudflare wants a click: the box is showing, and no token comes until it is ticked */
  onInteractive: () => void;
  /** the widget could not load or run (blocked script, bad key): the form goes on without it */
  onFail: () => void;
  /** change it to ask for a fresh token after one was spent */
  resetKey: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const cb = useRef({ onToken, onFail, onInteractive });
  useEffect(() => {
    cb.current = { onToken, onFail, onInteractive };
  });

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let gone = false;
    loadTurnstile()
      .then((ts) => {
        if (gone || !box.current) return;
        id.current = ts.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: "dark",
          appearance: "interaction-only",
          action: "cp-download",
          callback: (t: string) => cb.current.onToken(t),
          "before-interactive-callback": () => cb.current.onInteractive(),
          "expired-callback": () => cb.current.onToken(null),
          "error-callback": () => {
            cb.current.onToken(null);
            cb.current.onFail();
          },
        });
      })
      .catch(() => !gone && cb.current.onFail());
    return () => {
      gone = true;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey && id.current) {
      cb.current.onToken(null);
      window.turnstile?.reset(id.current);
    }
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} className="flex justify-center empty:hidden" />;
}
