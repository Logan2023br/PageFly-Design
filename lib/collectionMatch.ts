import { slugify } from "./collectionPages";

/* ==========================================================================
   Which page of a set a dropped file belongs to.

   A set's files come named every way: home.html, "Yorozu Denki - Home.html",
   "02 Product.pagefly", grantha-product-page.html, export-pages-2026-9-28
   .pagefly. So a file is read for every name it carries:

     - its file name, without the set's own name and a leading number;
     - an .html's <title>;
     - a .pagefly's page name: the file is a zip whose one entry is named
       "1 - AIRLAB - About.json", readable from the first bytes, no unzip.

   and each is matched to the set's pages by slug, by label, and by the kind
   of page (Product = product-page = pdp, About = about-us = our story …).
   The best match wins; a file that matches no page makes a new one, named by
   what it says it is — and its .html and .pagefly land on the same new page.
   New pages keep the number in their name as their order (01 Home, 02 …).
   ========================================================================== */

export type PageRef = { slug: string; label: string };
export type FileNames = { file: string; title?: string | null; inner?: string | null };
export type Placement = { slug: string; existing: boolean; order: number | null; via: string };

/* the kinds of page a store set has, and the words each goes by */
const KINDS: Record<string, string[]> = {
  home: ["home", "homepage", "home page", "index", "landing", "trang chu"],
  product: ["product", "product page", "product detail", "pdp", "san pham"],
  collection: ["collection", "collection page", "collections", "category", "catalog", "plp", "shop all", "danh muc"],
  about: ["about", "about us", "our story", "story", "gioi thieu"],
  contact: ["contact", "contact us", "lien he"],
  blog: ["blog", "blog article", "article", "blog post", "post", "journal", "news"],
  sale: ["sale", "sales", "offer", "promo", "promotion", "deal", "deals", "khuyen mai"],
  faq: ["faq", "faqs", "help"],
  cart: ["cart", "gio hang"],
  landing: ["lookbook"],
};

const words = (s: string) =>
  ` ${s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;

const has = (text: string, phrase: string) => phrase.trim() !== "" && text.includes(` ${phrase.trim()} `);

/** The kind a name says, by its longest alias in it. */
function kindIn(text: string): { kind: string; len: number } | null {
  let best: { kind: string; len: number } | null = null;
  for (const [kind, aliases] of Object.entries(KINDS))
    for (const a of aliases) if (has(text, a) && (!best || a.length > best.len)) best = { kind, len: a.length };
  return best;
}

/** "01 Home" / "1 - AIRLAB - About" → 1; none → null. */
const leadingNumber = (s: string) => {
  const m = /^\s*(\d{1,3})(?!\d)/.exec(s);
  return m ? Number(m[1]) : null;
};

/** A name stripped of its extension, the set's name and a leading number. */
function clean(name: string, setNames: string[]): string {
  let t = words(name.replace(/\.(html?|pagefly|json)$/i, ""));
  for (const s of setNames) {
    const w = words(s).trim();
    if (w) t = t.split(` ${w} `).join(" ");
  }
  return ` ${t.replace(/^\s*\d{1,3}\s/, " ").replace(/\s+/g, " ").trim()} `;
}

/** The page a file goes to among `pages`. */
export function placeFile(f: FileNames, pages: PageRef[], setNames: string[]): Placement {
  const names = [
    { via: "tên file", raw: f.file },
    { via: "tên trang trong .pagefly", raw: f.inner ?? "" },
    { via: "<title> trong html", raw: f.title ?? "" },
  ].filter((n) => n.raw.trim());
  const order = leadingNumber(f.inner ?? "") ?? leadingNumber(f.file);

  /* the names in order of trust — the file name, the .pagefly's own name,
     then the <title>, which may be the store's tagline: the first that
     matches a page decides */
  for (const n of names) {
    let best: { slug: string; score: number } | null = null;
    const consider = (slug: string, score: number) => {
      if (score > 0 && (!best || score > best.score)) best = { slug, score };
    };
    const text = clean(n.raw, setNames);
    const flat = text.trim().replace(/ /g, "-");
    const k = kindIn(text);
    for (const p of pages) {
      /* the whole name is the page: home.html on /home */
      if (flat === p.slug || flat === slugify(p.label)) consider(p.slug, 1000);
      /* the page's slug or label in the name, the longer the surer */
      const slugWords = words(p.slug.replace(/-/g, " "));
      const label = words(p.label);
      if (has(text, slugWords)) consider(p.slug, 100 + slugWords.length);
      if (has(text, label)) consider(p.slug, 100 + label.length);
      /* the same kind of page: Product ↔ product-page ↔ PDP */
      const pk = kindIn(slugWords) ?? kindIn(label);
      if (k && pk && k.kind === pk.kind) consider(p.slug, 50 + k.len);
    }
    const won = best as { slug: string; score: number } | null;
    if (won) return { slug: won.slug, existing: true, order, via: n.via };
  }

  /* a new page, named by what it says it is: its kind, else its name */
  const text = clean(names.find((n) => n.via !== "tên file" && clean(n.raw, setNames).trim())?.raw ?? f.file, setNames);
  const k = kindIn(text);
  const slug = (k ? KINDS[k.kind][0].replace(/ /g, "-") : slugify(text)) || slugify(f.file.replace(/\.[^.]+$/, "")) || "page";
  return { slug, existing: false, order, via: "trang mới" };
}

/** The page name inside a .pagefly: the zip's first entry, "1 - AIRLAB - About.json". */
export function pageflyInnerName(head: Uint8Array): string | null {
  if (head.length < 30 || head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) return null;
  const len = head[26] | (head[27] << 8);
  if (!len || 30 + len > head.length) return null;
  return new TextDecoder().decode(head.subarray(30, 30 + len)).replace(/^.*\//, "");
}

/** An html's <title>, from its first bytes. */
export function htmlTitle(head: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  return m ? m[1].replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() || null : null;
}
