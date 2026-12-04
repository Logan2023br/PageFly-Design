"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { collectionFileUrl, formatPrice } from "@/lib/collectionPages";
import type { CollectionSetRecord } from "@/lib/db/types";
import { Button, Icon, Panel } from "../../ui";
import type { IconName } from "@/lib/icons";
import { PageThumb } from "../../landing/PagePreview";
import { MONO, api } from "./shared";
import { TsReview } from "./TsReview";
import { ClaudeBuild } from "./ClaudeBuild";
import { ClaudeReview } from "./ClaudeReview";

/* ==========================================================================
   /design/admin/collections — every set, in the order the public page shows
   them.

   A ROW PER SET, NOT A CARD GRID. What an operator does here is compare and
   reorder — which are visible, which cost money, which is first — and a list
   reads down one column where a grid makes the eye zig-zag. The cover is small
   because it is recognition, not inspection; inspection is the editor.

   THE COMMON ACTS ARE ON THE ROW. Hiding a set, moving it and opening it live
   are one press each without opening the editor; only changing what is IN the
   set needs the editor. The TS team's review sits above them — see TsReview.
   None of these presses is an analytics event: the counts are the public's.
   ========================================================================== */

export function CollectionSetsAdmin({
  initial,
  missing: initialMissing,
}: {
  initial: CollectionSetRecord[];
  /** built-in sets not in the table yet, by name */
  missing: string[];
}) {
  const router = useRouter();
  const [sets, setSets] = useState(initial);
  const [missing, setMissing] = useState(initialMissing);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const reload = async () => {
    const res = await api<{ sets: CollectionSetRecord[]; missing: string[] }>(
      "/api/admin/collection-pages",
    );
    if (res.ok) {
      setSets(res.sets);
      setMissing(res.missing);
    }
  };

  const run = async (key: string, act: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(key);
    setError(null);
    const res = await act();
    if (!res.ok) setError(res.error ?? "Something went wrong.");
    await reload();
    setBusy(null);
  };

  const create = async () => {
    if (!name.trim()) return;
    setBusy("create");
    setError(null);
    const res = await api<{ id: string }>("/api/admin/collection-pages", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    if (res.ok) router.push(`/design/admin/collections/${res.id}`);
    else {
      setError(res.error);
      setBusy(null);
    }
  };

  const move = (at: number, by: -1 | 1) => {
    const ids = sets.map((s) => s.id);
    const to = at + by;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    /* Moved on screen now; the answer replaces it with what was stored. */
    setSets(ids.map((id) => sets.find((s) => s.id === id)!));
    void run(`move-${ids[to]}`, () =>
      api("/api/admin/collection-pages", { method: "PUT", body: JSON.stringify({ ids }) }),
    );
  };

  const toggle = (set: CollectionSetRecord) =>
    run(`vis-${set.id}`, () =>
      api(`/api/admin/collection-pages/${set.id}`, {
        method: "PATCH",
        /* Hide takes a set off either listing; Show puts a hidden one on the
           public page. Preview is chosen in the set's own settings. */
        body: JSON.stringify({
          ...settingsOf(set),
          visibility: set.visibility === "hidden" ? "visible" : "hidden",
        }),
      }),
    );

  const remove = (set: CollectionSetRecord) => {
    if (
      !window.confirm(
        `Delete “${set.name}” and all ${set.pages.length} of its pages? This cannot be undone.`,
      )
    )
      return;
    void run(`del-${set.id}`, () =>
      api(`/api/admin/collection-pages/${set.id}`, { method: "DELETE" }),
    );
  };

  const visible = sets.filter((s) => s.visibility === "visible").length;
  const preview = sets.filter((s) => s.visibility === "preview").length;
  const hidden = sets.length - visible - preview;
  const paid = sets.filter((s) => s.access === "paid").length;
  const pages = sets.reduce((n, s) => n + s.pages.length, 0);
  const noPagefly = sets.filter((s) => !s.pages.some((p) => p.pageflySize !== null)).length;
  const tsDone = sets.filter((s) => s.review?.doneAt).length;

  /* Search by the set's name or slug, ignoring case and accents, within the
     filter picked on the numbers above. While either is on, the arrows are
     off: moving among a filtered few would be guesswork. */
  const q = fold(query.trim());
  const found = sets.filter((s) => FILTERS[filter].test(s) && (!q || fold(`${s.name} ${s.slug}`).includes(q)));
  const narrowed = q !== "" || filter !== "all";

  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      {/* 1. the library in numbers — each number is also the filter for the list */}
      <section aria-label="Thư viện" className="grid gap-4 rounded-pf-card border border-pf-border bg-pf-card px-5 py-4">
        <div className="flex flex-wrap items-end gap-x-9 gap-y-4">
          <Stat n={sets.length} label="bộ" sub={`${fmtN(pages)} trang`} on={filter === "all"} onClick={() => setFilter("all")} big />
          <Stat n={visible} label="Live" dot="bg-pf-success" on={filter === "visible"} onClick={() => setFilter("visible")} />
          <Stat n={preview} label="Preview" dot="bg-pf-primary-hi" on={filter === "preview"} onClick={() => setFilter("preview")} />
          <Stat n={hidden} label="Ẩn" dot="bg-pf-faint" on={filter === "hidden"} onClick={() => setFilter("hidden")} />
          <Stat n={paid} label="Trả phí" dot="bg-pf-warn" on={filter === "paid"} onClick={() => setFilter("paid")} />
          <span aria-hidden className="hidden h-10 w-px bg-pf-border lg:block" />
          <Stat n={tsDone} of={sets.length} label="TS đã review" on={filter === "nots"} onClick={() => setFilter(filter === "nots" ? "all" : "nots")} hint="Bấm để xem bộ chưa review" />
          <Stat n={noPagefly} label="Thiếu .pagefly" warn={noPagefly > 0} on={filter === "nopagefly"} onClick={() => setFilter("nopagefly")} />
        </div>
        {/* where the library stands: live, in preview, hidden — one bar */}
        <div className="flex h-1.5 overflow-hidden rounded-full bg-pf-bg-deep" role="img" aria-label={`${visible} live, ${preview} preview, ${hidden} ẩn`}>
          <span className="bg-pf-success" style={{ width: `${(visible / Math.max(1, sets.length)) * 100}%` }} />
          <span className="bg-pf-primary-hi" style={{ width: `${(preview / Math.max(1, sets.length)) * 100}%` }} />
          <span className="bg-pf-faint/50" style={{ width: `${(hidden / Math.max(1, sets.length)) * 100}%` }} />
        </div>
      </section>

      {/* 2. what runs by itself */}
      <div className="grid gap-3">
        <ClaudeReview
          sets={sets.map((s) => {
            const why = s.visibility === "hidden" ? "đang ẩn" : s.access === "paid" ? "bộ trả phí" : !s.pages.some((p) => p.pageflySize !== null) ? "chưa có .pagefly" : undefined;
            return { slug: s.slug, name: s.name, reviewable: !why, why, reviewed: !!s.review?.doneAt };
          })}
        />
        <ClaudeBuild />
      </div>

      {/* 3. the list's own bar: find, then add */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_220px]">
          <Icon name="Search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-pf-faint" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Tìm bộ theo tên hoặc slug"
            aria-label="Tìm bộ theo tên hoặc slug"
            className="h-10 w-full rounded-pf-md border border-pf-border bg-pf-bg-deep pl-9 pr-24 text-[13.5px] text-pf-text outline-none transition-colors focus:border-pf-primary-hi"
          />
          {narrowed && (
            <span className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-pf-faint ${MONO}`}>
              {found.length} / {sets.length}
            </span>
          )}
        </div>
        {filter !== "all" && (
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="inline-flex h-10 items-center gap-1.5 rounded-pf-md border border-pf-primary-hi/40 bg-pf-primary/10 px-3 text-[12.5px] font-semibold text-pf-text"
          >
            {FILTERS[filter].label}
            <Icon name="X" size={13} />
          </button>
        )}
        <Link
          href="/collection-pages"
          target="_blank"
          className="inline-flex h-10 items-center gap-2 rounded-pf-md border border-pf-border px-3.5 text-[13px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text"
        >
          <Icon name="ArrowUpRight" size={15} />
          Trang công khai
        </Link>
        <Button icon="Plus" onClick={() => setCreating(true)}>
          Bộ mới
        </Button>
      </div>

      {creating && (
        <Panel className="flex flex-wrap items-center gap-2 p-3">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
              if (e.key === "Escape") setCreating(false);
            }}
            placeholder="Tên store, vd: Maison Verde"
            className="min-w-0 flex-1 rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2 text-[13.5px] text-pf-text outline-none transition-colors focus:border-pf-primary-hi"
          />
          <Button onClick={() => void create()} disabled={!name.trim() || busy === "create"}>
            {busy === "create" ? "Đang tạo…" : "Tạo và thêm trang"}
          </Button>
          <Button variant="quiet" onClick={() => setCreating(false)}>
            Huỷ
          </Button>
          <p className="basis-full text-[12px] text-pf-faint">Bộ mới bắt đầu ở trạng thái Ẩn: không ai thấy cho tới khi có trang và bạn bật lên.</p>
        </Panel>
      )}

      {missing.length > 0 && (
        <Panel className="flex flex-wrap items-center justify-between gap-3 border-pf-primary-hi/30 p-4">
          <div className="grid gap-0.5">
            <p className="text-[13.5px] font-semibold text-pf-text">
              {missing.length} built-in {missing.length === 1 ? "set is" : "sets are"} not here yet
            </p>
            <p className="text-[12.5px] text-pf-muted">
              {missing.join(", ")} — copied in with every page and file, as free downloads. The
              three landing sets arrive visible, the others as Visible preview.
            </p>
          </div>
          <Button
            icon="Download"
            onClick={() =>
              void run("seed", () =>
                api("/api/admin/collection-pages/seed", { method: "POST" }),
              )
            }
            disabled={busy === "seed"}
          >
            {busy === "seed" ? "Importing…" : `Import ${missing.length}`}
          </Button>
        </Panel>
      )}

      {error && (
        <p role="alert" className="text-[13px] text-pf-danger">
          {error}
        </p>
      )}

      {/* 4. the sets, in the public page's order */}
      {sets.length === 0 ? (
        <Panel className="grid place-items-center gap-2 px-6 py-16 text-center">
          <Icon name="LayoutGrid" size={28} className="text-pf-faint" />
          <p className="text-[14px] font-semibold text-pf-text">Chưa có bộ nào</p>
          <p className="max-w-sm text-[13px] text-pf-muted">Tạo một bộ, rồi thả file .html và .pagefly của nó vào.</p>
        </Panel>
      ) : found.length === 0 ? (
        <Panel className="grid place-items-center gap-2 px-6 py-12 text-center">
          <Icon name="Search" size={24} className="text-pf-faint" />
          <p className="text-[13.5px] text-pf-muted">Không có bộ nào khớp{q ? ` “${query.trim()}”` : ""}{filter !== "all" ? ` trong “${FILTERS[filter].label}”` : ""}.</p>
        </Panel>
      ) : (
        <ul className="grid gap-2">
          {found.map((set) => {
            const at = sets.indexOf(set);
            const cover = set.pages.find((p) => p.htmlSize !== null);
            const shown = set.pages.filter((p) => p.htmlSize !== null).length;
            const withPagefly = set.pages.filter((p) => p.pageflySize !== null).length;
            return (
              <li
                key={set.id}
                className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-pf-card border border-pf-border bg-pf-card px-3 py-2.5 transition-[opacity,border-color] hover:border-pf-border-hi sm:flex-nowrap ${
                  busy?.endsWith(set.id) ? "opacity-60" : ""
                }`}
              >
                <div className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => move(at, -1)}
                    disabled={at === 0 || busy !== null || narrowed}
                    aria-label={`Đưa ${set.name} lên`}
                    className="grid size-6 place-items-center rounded-pf-sm text-pf-faint transition-colors hover:bg-pf-card-hi hover:text-pf-text disabled:opacity-25"
                  >
                    <Icon name="ArrowUp" size={13} />
                  </button>
                  <span className={`text-center text-[10.5px] text-pf-faint ${MONO}`}>{at + 1}</span>
                  <button
                    type="button"
                    onClick={() => move(at, 1)}
                    disabled={at === sets.length - 1 || busy !== null || narrowed}
                    aria-label={`Đưa ${set.name} xuống`}
                    className="grid size-6 place-items-center rounded-pf-sm text-pf-faint transition-colors hover:bg-pf-card-hi hover:text-pf-text disabled:opacity-25"
                  >
                    <Icon name="ArrowDown" size={13} />
                  </button>
                </div>

                <Link
                  href={`/design/admin/collections/${set.id}`}
                  className="relative block aspect-[4/3] w-[104px] shrink-0 overflow-hidden rounded-pf-md border border-pf-border bg-pf-bg-deep"
                >
                  {cover ? (
                    <PageThumb
                      set={{ id: set.slug, name: set.name, blurb: set.blurb, pages: [] }}
                      page={{
                        slug: cover.slug,
                        label: cover.label,
                        blurb: cover.blurb,
                        src: collectionFileUrl(set.slug, cover.slug, "html", cover.updatedAt),
                      }}
                      lazy
                    />
                  ) : (
                    <span className="grid h-full place-items-center text-[11px] text-pf-faint">Chưa có ảnh</span>
                  )}
                </Link>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <Link href={`/design/admin/collections/${set.id}`} className="truncate text-[15px] font-semibold tracking-[-0.01em] text-pf-text hover:underline">
                      {set.name}
                    </Link>
                    <StateMark visibility={set.visibility} />
                    {set.access === "paid" && (
                      <span className={`rounded-pf-pill border border-pf-warn/30 bg-pf-warn/10 px-2 py-0.5 text-[11px] font-semibold text-pf-warn ${MONO}`}>
                        {formatPrice(set.priceCents) ?? "Trả phí"}
                      </span>
                    )}
                  </div>
                  <p className={`mt-1 truncate text-[12px] text-pf-faint ${MONO}`}>
                    /{set.slug} · {set.pages.length} trang
                    {shown < set.pages.length && ` · ${set.pages.length - shown} chưa có ảnh`}
                    {withPagefly < set.pages.length && <span className="text-pf-warn"> · {set.pages.length - withPagefly} thiếu .pagefly</span>}
                    {" · "}
                    {new Date(set.updatedAt).toLocaleDateString("vi-VN")}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[12.5px] text-pf-muted">{set.blurb || "Chưa có mô tả."}</p>
                </div>

                <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-1.5 sm:w-auto">
                  <TsReview set={set} onSaved={(saved) => setSets((all) => all.map((s) => (s.id === saved.id ? saved : s)))} />
                  <Link
                    href={`/design/admin/collections/${set.id}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-pf-md bg-pf-primary px-3 text-[12.5px] font-semibold text-white shadow-pf-button transition-colors hover:bg-pf-primary-hi"
                  >
                    <Icon name="Pencil" size={13} />
                    Edit
                  </Link>
                  <RowMenu label="Tải xuống" icon="Download">
                    <MenuLink
                      href={withPagefly ? collectionFileUrl(set.slug, "all", "pagefly", set.updatedAt) : null}
                      download={`${set.slug}.pagefly`}
                      title=".pagefly cả bộ"
                      note="1 file, import một lần"
                    />
                    <MenuLink href={withPagefly ? `/api/admin/collection-pages/${set.id}/pagefly` : null} download title=".pagefly từng trang" note={`zip ${withPagefly} file`} />
                    <MenuLink href={shown ? `/api/admin/collection-pages/${set.id}/html` : null} download title="HTML" note={`zip ${shown} file`} />
                  </RowMenu>
                  <RowMenu label="Thêm" icon="Ellipsis">
                    <MenuButton icon={set.visibility === "hidden" ? "Eye" : "EyeOff"} onClick={() => void toggle(set)} disabled={busy !== null}>
                      {set.visibility === "hidden" ? "Hiện lên trang công khai" : "Ẩn bộ này"}
                    </MenuButton>
                    <MenuLink
                      href={`/collection-pages/${set.slug}`}
                      newTab
                      title="Mở trang của bộ"
                      note={set.visibility === "hidden" ? "chỉ admin xem được" : "trang công khai"}
                    />
                    <MenuButton icon="Trash2" danger onClick={() => remove(set)} disabled={busy !== null}>
                      Xoá bộ
                    </MenuButton>
                  </RowMenu>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---- the filters the numbers set ---------------------------------------------- */

type Filter = "all" | "visible" | "preview" | "hidden" | "paid" | "nots" | "nopagefly";
const FILTERS: Record<Filter, { label: string; test: (s: CollectionSetRecord) => boolean }> = {
  all: { label: "Tất cả", test: () => true },
  visible: { label: "Live", test: (s) => s.visibility === "visible" },
  preview: { label: "Preview", test: (s) => s.visibility === "preview" },
  hidden: { label: "Ẩn", test: (s) => s.visibility === "hidden" },
  paid: { label: "Trả phí", test: (s) => s.access === "paid" },
  nots: { label: "Chưa TS review", test: (s) => !s.review?.doneAt },
  nopagefly: { label: "Thiếu .pagefly", test: (s) => !s.pages.some((p) => p.pageflySize !== null) },
};

const fmtN = (n: number) => n.toLocaleString("en-US");

/** One number of the library, pressed to filter the list by it. */
function Stat({
  n,
  of,
  label,
  sub,
  dot,
  warn,
  big,
  on,
  hint,
  onClick,
}: {
  n: number;
  of?: number;
  label: string;
  sub?: string;
  dot?: string;
  warn?: boolean;
  big?: boolean;
  on: boolean;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={hint ?? `Lọc: ${label}`}
      className={`group grid gap-0.5 border-b-2 pb-1 text-left transition-colors ${on ? "border-pf-primary-hi" : "border-transparent hover:border-pf-border-hi"}`}
    >
      <span className={`${MONO} font-medium leading-none tracking-[-0.03em] ${big ? "text-[34px]" : "text-[24px]"} ${warn ? "text-pf-warn" : "text-pf-text"}`}>
        {fmtN(n)}
        {of !== undefined && <span className="text-[15px] text-pf-faint">/{fmtN(of)}</span>}
      </span>
      <span className="flex items-center gap-1.5 text-[12px] text-pf-muted group-hover:text-pf-body">
        {dot && <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />}
        {label}
        {sub && <span className={`text-pf-faint ${MONO}`}>· {sub}</span>}
      </span>
    </button>
  );
}

/** Where a set is shown: a dot and a word, not a badge — the list has a lot of them. */
function StateMark({ visibility }: { visibility: CollectionSetRecord["visibility"] }) {
  const [dot, text, cls] =
    visibility === "visible" ? ["bg-pf-success", "Live", "text-pf-success"] : visibility === "preview" ? ["bg-pf-primary-hi", "Preview", "text-pf-primary-hi"] : ["bg-pf-faint", "Ẩn", "text-pf-faint"];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${cls}`}>
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
      {text}
    </span>
  );
}

/* ---- a small menu on a row: the downloads, and the rarer acts ------------------ */

function RowMenu({ label, icon, children }: { label: string; icon: IconName; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative" onClick={(e) => (e.target as HTMLElement).closest("[data-menu-item]") && setOpen(false)}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
        className={`grid size-8 place-items-center rounded-pf-md border text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text ${open ? "border-pf-primary-hi" : "border-pf-border"}`}
      >
        <Icon name={icon} size={15} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1.5 grid min-w-[230px] gap-0.5 rounded-pf-md border border-pf-border-hi bg-pf-bg-alt p-1 shadow-pf-float">
          {children}
        </div>
      )}
    </div>
  );
}

function MenuLink({ href, title, note, download, newTab }: { href: string | null; title: string; note?: string; download?: string | boolean; newTab?: boolean }) {
  const cls = "grid gap-0.5 rounded-pf-sm px-3 py-2 text-left";
  if (!href)
    return (
      <span className={`${cls} cursor-not-allowed opacity-45`} role="menuitem" aria-disabled>
        <span className="text-[12.5px] font-semibold text-pf-body">{title}</span>
        <span className="text-[11.5px] text-pf-faint">chưa có file</span>
      </span>
    );
  return (
    <a
      data-menu-item
      role="menuitem"
      href={href}
      {...(download ? { download: download === true ? "" : download } : {})}
      {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}
      className={`${cls} hover:bg-pf-card-hi`}
    >
      <span className="text-[12.5px] font-semibold text-pf-text">{title}</span>
      {note && <span className={`text-[11.5px] text-pf-faint ${MONO}`}>{note}</span>}
    </a>
  );
}

function MenuButton({ icon, danger, disabled, onClick, children }: { icon: IconName; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      data-menu-item
      role="menuitem"
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex items-center gap-2 rounded-pf-sm px-3 py-2 text-left text-[12.5px] font-semibold transition-colors disabled:opacity-45 ${
        danger ? "text-pf-danger hover:bg-pf-danger/10" : "text-pf-text hover:bg-pf-card-hi"
      }`}
    >
      <Icon name={icon} size={14} />
      {children}
    </button>
  );
}

/** A set's editable fields, as PATCH takes them. */
export function settingsOf(set: CollectionSetRecord) {
  return {
    name: set.name,
    slug: set.slug,
    blurb: set.blurb,
    visibility: set.visibility,
    access: set.access,
    priceCents: set.priceCents,
    buyUrl: set.buyUrl,
  };
}

/** lowercase, without accents, so "tet" finds "Tết" */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLowerCase();
}
