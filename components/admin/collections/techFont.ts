import { Geist, Geist_Mono } from "next/font/google";

/* The Collection pages screens' type: Geist for the words, Geist Mono for
   what is counted or typed by a machine — numbers, slugs, dates. Set as CSS
   variables on the screen's wrapper (TECH_FONT), read with the `font-tech`
   and `font-tech-mono` utilities below. */
const geist = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-tech", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin", "latin-ext"], variable: "--font-tech-mono", display: "swap" });

/** On the screen's wrapper: the two faces, and Geist as its text. */
export const TECH_FONT = `${geist.variable} ${geistMono.variable} font-[family-name:var(--font-tech)]`;
