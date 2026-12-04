import type { Metadata, Viewport } from "next";
import { Space_Grotesk, Geist, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { WEBFONT_CSS_URL } from "@/lib/styleTokens";
import {
  GoogleTagManagerHead,
  GoogleTagManagerNoScript,
} from "@/components/GoogleTagManager";

/* Three faces, each with one job — a technical look, not one font for all:
     display  Space Grotesk   headings, titles, the big numbers' words
     body     Geist           everything read: copy, labels, buttons, fields
     mono     JetBrains Mono  what a machine counts or types: numbers, slugs,
                              dates, sizes, codes, ids
   All three carry Vietnamese. Swapping one is a change to its call only — the
   `--pf-font-*` variable names are what the token layer consumes. */
const display = Space_Grotesk({
  variable: "--pf-font-display",
  subsets: ["latin", "latin-ext", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const body = Geist({
  variable: "--pf-font-body",
  subsets: ["latin", "latin-ext", "vietnamese"],
  display: "swap",
});

const mono = JetBrains_Mono({
  variable: "--pf-font-mono",
  subsets: ["latin", "latin-ext", "vietnamese"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "PageFly Design — see your store as pages, before you build them",
  description:
    "Describe your store and get a visual mockup of every page you need.",
};

/* ==========================================================================
   Without this a phone renders the page at a virtual width of about 980px and
   then zooms the whole thing out to fit. Everything is laid out for a desktop
   and displayed at a third of its size: text is unreadable, and every tap
   target is small enough that taps land beside it — which reads as the app
   simply not responding.

   `maximumScale` is deliberately not set. Locking zoom would stop a merchant
   pinching into a mockup, which is the one thing they most want to do on a
   phone, and it fails accessibility guidance for anyone who needs to magnify.
   ========================================================================== */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    /* suppressHydrationWarning on html and body only.
       Browser extensions stamp attributes onto these two elements before React
       loads — Google Tag Assistant adds `data-tag-assistant-prod-present`, for
       instance — and React reports every one as a hydration mismatch. The
       warnings are noise that buries real mismatches, and suppression here does
       not extend to any element we actually render. */
    <html
      lang="en"
      suppressHydrationWarning
      className={`${display.variable} ${body.variable} ${mono.variable}`}
    >
      {/* Tailwind Preflight is not imported, so the host document gets its
          margin reset inline rather than via a global stylesheet rule. When
          this feature is embedded into pagefly.io only the `.pfd-root` tree
          ships — this file does not. */}
      <head>
        {/* The mockup families, loaded by their real names.
            next/font above covers the app's own chrome through CSS variables, but
            the mockups name their families literally — and next/font's faces have
            hashed names, so a literal "Inter" never matched one. Loading them here
            by name is what makes a mockup show the font it asks for, and the same
            stylesheet is referenced by every exported page so the imported result
            matches. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link rel="stylesheet" href={WEBFONT_CSS_URL} />

        {/* LAST IN THE HEAD, not first, and that is deliberate. Google's
            snippet says "as high as possible" — written for a hand-made page,
            where the only cost of being early is nothing. Here the three lines
            above it are `preconnect` hints and the font stylesheet, and those
            have to be first or the browser opens the font connections late and
            every page renders in a fallback face for a moment.

            GTM loses nothing by being fourth: it is `afterInteractive`, so it
            starts after hydration either way. See components/GoogleTagManager. */}
        <GoogleTagManagerHead />
      </head>
      <body suppressHydrationWarning style={{ margin: 0 }}>
        {/* Immediately after the opening tag, as the snippet requires. */}
        <GoogleTagManagerNoScript />
        {children}
      </body>
    </html>
  );
}
