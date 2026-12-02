import "server-only";

import { isPublicHost } from "@/lib/storeExists";
import type { RsoPage } from "./types";

/* ==========================================================================
   The store's stock read live from its own storefront, not from the Radar
   (which re-scans a store about once a week):

     a product page (/products/{handle})  → that product's {handle}.js
     any other page                       → the products it links to, the
                                            ones named on the Radar row

   Shopify answers {handle}.js with `available` (some variant can be
   bought); 404 = the product is gone. A store we cannot read (password,
   blocked, no match) is "unknown" — never told it is still out of stock.
   ========================================================================== */

export type StockState = "out" | "in" | "unknown";
export type PageStock = { title: string; path: string; state: StockState; out: string[]; why?: string };
export type StoreStock = { state: StockState; pages: PageStock[] };

const UA = "Mozilla/5.0 (compatible; PageFlySupport/1.0)";
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");

/* The domain and paths come from AC2 (a merchant's own domain): only public
   hosts over https, and every redirect hop held to the same rule — a
   storefront cannot bounce us to localhost or the cloud metadata address. */
const hostOk = new Map<string, Promise<boolean>>();
const publicHost = (h: string) => {
  const k = h.toLowerCase();
  if (!hostOk.has(k)) {
    if (hostOk.size > 500) hostOk.clear();
    hostOk.set(k, isPublicHost(k).catch(() => false));
  }
  return hostOk.get(k)!;
};

async function get(url: string): Promise<Response | null> {
  try {
    let at = new URL(url);
    for (let hop = 0; hop <= 4; hop++) {
      if (at.protocol !== "https:" || at.username || at.password || !(await publicHost(at.hostname))) return null;
      const r = await fetch(at, { headers: { "user-agent": UA, accept: "*/*" }, redirect: "manual", signal: AbortSignal.timeout(15_000), cache: "no-store" });
      const loc = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!loc) return r;
      at = new URL(loc, at);
    }
    return null;
  } catch {
    return null;
  }
}

const safePath = (p: string) => /^\/(?![\/\\])[^\s@\\]*$/.test(p);

type Product = { handle: string; title: string; available: boolean } | "gone" | null;

async function product(domain: string, handle: string): Promise<Product> {
  const r = await get(`https://${domain}/products/${encodeURIComponent(handle)}.js`);
  if (!r) return null;
  if (r.status === 404) return "gone";
  if (!r.ok) return null;
  try {
    const j = (await r.json()) as { title?: string; available?: boolean };
    return { handle, title: String(j.title ?? handle), available: j.available === true };
  } catch {
    return null; /* a password page answers 200 with HTML */
  }
}

const handleOf = (path: string) => /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/([^/?#]+)/i.exec(path)?.[1] ?? null;

async function pageStock(domain: string, p: RsoPage): Promise<PageStock> {
  const base = { title: p.title, path: p.path };
  if (!safePath(p.path)) return { ...base, state: "unknown", out: [], why: "đường dẫn page không hợp lệ" };
  const direct = handleOf(p.path);
  if (direct) {
    const x = await product(domain, direct);
    if (x === null) return { ...base, state: "unknown", out: [], why: "không đọc được sản phẩm" };
    if (x === "gone") return { ...base, state: "out", out: [p.products[0] || direct], why: "sản phẩm đã bị xoá" };
    return { ...base, state: x.available ? "in" : "out", out: x.available ? [] : [x.title] };
  }
  /* another page: the products it links to, matched to the names the Radar gave */
  const r = await get(`https://${domain}${p.path}`);
  if (!r?.ok) return { ...base, state: "unknown", out: [], why: `không mở được page (${r?.status ?? "lỗi mạng"})` };
  const html = await r.text();
  const handles = [...new Set([...html.matchAll(/\/products\/([a-z0-9][a-z0-9\-_%.]*)/gi)].map((m) => m[1].replace(/\.(js|json)$/, "")))].slice(0, 60);
  const names = p.products.map(norm).filter(Boolean);
  if (!handles.length || !names.length) return { ...base, state: "unknown", out: [], why: "page không có link sản phẩm để đối chiếu" };
  const found: Exclude<Product, "gone" | null>[] = [];
  for (let i = 0; i < handles.length; i += 8) {
    const batch = await Promise.all(handles.slice(i, i + 8).map((h) => product(domain, h)));
    for (const x of batch) if (x && x !== "gone") found.push(x);
  }
  const matched = found.filter((x) => {
    const t = norm(x.title);
    return names.some((n) => t === n || t.includes(n) || n.includes(t));
  });
  if (!matched.length) return { ...base, state: "unknown", out: [], why: "không khớp được tên sản phẩm Radar với page" };
  const out = matched.filter((x) => !x.available).map((x) => x.title);
  return { ...base, state: out.length ? "out" : "in", out };
}

/** Every page on the case: out if any page still shows a product shoppers cannot buy. */
export async function storeStock(domain: string, pages: RsoPage[]): Promise<StoreStock> {
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domain)) return { state: "unknown", pages: [] };
  const res: PageStock[] = [];
  for (const p of pages.slice(0, 8)) res.push(await pageStock(domain, p));
  const state: StockState = res.some((p) => p.state === "out") ? "out" : res.length && res.every((p) => p.state === "in") ? "in" : "unknown";
  return { state, pages: res };
}
