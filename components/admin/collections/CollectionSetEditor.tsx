"use client";

import { htmlTitle, pageflyInnerName, placeFile } from "@/lib/collectionMatch";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  MAX_FILE_BYTES,
  collectionFileUrl,
  formatBytes,
  formatPrice,
  slugify,
} from "@/lib/collectionPages";
import type { CollectionFileKind, CollectionPageMeta, CollectionSetRecord } from "@/lib/db/types";
import { Button, Icon, Panel } from "../../ui";
import { PageThumb } from "../../landing/PagePreview";
import { settingsOf } from "./CollectionSetsAdmin";
import { FIELD, MONO, Segmented, api } from "./shared";

/* ==========================================================================
   ONE SET: ITS PAGES ON THE LEFT, ITS SETTINGS ON THE RIGHT.

   The pages are the work, so they get the width. The settings are a short
   form that is set once and checked often, so they sit beside the pages where
   "is this visible, and is it free" can be read without scrolling past seven
   thumbnails.

   FILES GO IN BY DROPPING THEM. A set is fourteen files — an .html and a
   .pagefly per page — and they are paired by name, so a folder dragged in
   whole becomes one row per page. Dropping a file whose name matches a page
   replaces that file on that page; a new name adds a page.

   UPLOADED ONE AT A TIME, IN ORDER. The .html and the .pagefly of a new page
   would otherwise race to create the same page, and the second would lose.
   ========================================================================== */

type Upload = { key: string; name: string; to?: string; state: "waiting" | "sending" | "done" | "failed"; error?: string };

/** The kind a file name says it is, by extension alone — what a drop onto one
    page's box needs, since there the name no longer has to match the page. */
const kindOf = (name: string): CollectionFileKind | null =>
  /\.pagefly$/i.test(name) ? "pagefly" : /\.html?$/i.test(name) ? "html" : null;

const toPrice = (cents: number | null) => (cents === null ? "" : String(cents / 100));

export function CollectionSetEditor({ initial }: { initial: CollectionSetRecord }) {
  const router = useRouter();
  const [set, setSet] = useState(initial);
  const [draft, setDraft] = useState(() => ({
    ...settingsOf(initial),
    price: toPrice(initial.priceCents),
  }));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busyPage, setBusyPage] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uploadSeq = useRef(0);
  /** which page and file a "Replace" press is for */
  const replacing = useRef<{ slug: string; kind: CollectionFileKind } | null>(null);

  const priceCents = draft.price.trim() === "" ? null : Math.round(Number(draft.price) * 100);
  const saved_ = settingsOf(set);
  const dirty =
    draft.name !== saved_.name ||
    draft.slug !== saved_.slug ||
    draft.blurb !== saved_.blurb ||
    draft.visibility !== saved_.visibility ||
    draft.access !== saved_.access ||
    (draft.access === "paid" && priceCents !== saved_.priceCents);

  const previewable = set.pages.filter((p) => p.htmlSize !== null).length;
  const downloadable = set.pages.filter((p) => p.pageflySize !== null).length;

  const save = async () => {
    if (draft.access === "paid" && (priceCents === null || Number.isNaN(priceCents))) {
      setError("A paid set needs a price.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await api<{ set: CollectionSetRecord }>(`/api/admin/collection-pages/${set.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: draft.name,
        slug: draft.slug,
        blurb: draft.blurb,
        visibility: draft.visibility,
        access: draft.access,
        /* A free set keeps no price: switching back to paid later starts from
           an empty field rather than from a number nobody re-checked. */
        priceCents: draft.access === "paid" ? priceCents : null,
        buyUrl: null,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSet(res.set);
    setDraft({ ...settingsOf(res.set), price: toPrice(res.set.priceCents) });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  /* ---- files ---- */

  const send = async (files: File[], forced?: { slug: string; kind: CollectionFileKind }) => {
    type Item = Upload & { file: File; slug: string; kind: CollectionFileKind; order: number | null; fresh: boolean };
    const queue: Item[] = [];
    const rejected: Upload[] = [];
    const pages = set.pages.map((p) => ({ slug: p.slug, label: p.label }));
    for (const [i, file] of files.entries()) {
      const key = `${++uploadSeq.current}-${i}-${file.name}`;
      const kind = kindOf(file.name);
      if (!kind) {
        rejected.push({ key, name: file.name, state: "failed", error: "Only .html and .pagefly files." });
      } else if (forced && kind !== forced.kind) {
        rejected.push({ key, name: file.name, state: "failed", error: `Expected a .${forced.kind} file.` });
      } else if (file.size > MAX_FILE_BYTES) {
        rejected.push({ key, name: file.name, state: "failed", error: "Over 4 MB." });
      } else if (forced) {
        queue.push({ key, name: file.name, state: "waiting", file, slug: forced.slug, kind, order: null, fresh: false });
      } else {
        /* which page it is: its name, the page name inside a .pagefly, an .html's <title> */
        const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
        const placed = placeFile(
          {
            file: file.name,
            inner: kind === "pagefly" ? pageflyInnerName(head) : null,
            title: kind === "html" ? htmlTitle(new TextDecoder().decode(head)) : null,
          },
          pages,
          [set.name, set.slug, draft.name],
        );
        const label = set.pages.find((p) => p.slug === placed.slug)?.label;
        queue.push({
          key,
          name: file.name,
          to: label ? `→ ${label}` : `→ new page /${placed.slug}`,
          state: "waiting",
          file,
          slug: placed.slug,
          kind,
          order: placed.order,
          fresh: !placed.existing,
        });
      }
    }
    /* Pages keep the order they were dropped in, a numbered name (01 Home)
       first by its number — and within one page the preview goes first: it is
       what makes the page show, so a slow upload leaves a previewable page. */
    const firstSeen = new Map<string, number>();
    queue.forEach((q, i) => firstSeen.has(q.slug) || firstSeen.set(q.slug, (q.order ?? 1000) * 1000 + i));
    queue.sort(
      (a, b) =>
        firstSeen.get(a.slug)! - firstSeen.get(b.slug)! ||
        (a.kind === b.kind ? 0 : a.kind === "html" ? -1 : 1),
    );
    setUploads((u) => [...rejected, ...queue.map(({ key, name, to, state }) => ({ key, name, to, state })), ...u].slice(0, 40));

    const mark = (key: string, patch: Partial<Upload>) =>
      setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));

    let latest: CollectionSetRecord | null = null;
    for (const item of queue) {
      mark(item.key, { state: "sending" });
      const res = await api<{ set: CollectionSetRecord }>(
        `/api/admin/collection-pages/${set.id}/files?slug=${encodeURIComponent(item.slug)}&kind=${item.kind}`,
        { method: "POST", body: item.file, headers: { "Content-Type": "application/octet-stream" } },
      );
      if (res.ok) {
        latest = res.set;
        setSet(res.set);
        mark(item.key, { state: "done" });
      } else {
        mark(item.key, { state: "failed", error: res.error });
      }
    }

    /* a new page named with a number goes to that place: "08 FAQ" is the 8th */
    const numbered = new Map<string, number>();
    for (const q of queue) if (q.fresh && q.order !== null && !numbered.has(q.slug)) numbered.set(q.slug, q.order);
    const got = latest as CollectionSetRecord | null;
    if (got && numbered.size) {
      const fresh = got.pages.filter((p) => numbered.has(p.slug)).sort((a, b) => numbered.get(a.slug)! - numbered.get(b.slug)!);
      const ids = got.pages.filter((p) => !numbered.has(p.slug)).map((p) => p.id);
      for (const p of fresh) ids.splice(Math.min(Math.max(numbered.get(p.slug)! - 1, 0), ids.length), 0, p.id);
      if (ids.join() !== got.pages.map((p) => p.id).join()) void pageCall("order", { method: "PUT", body: JSON.stringify({ ids }) });
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void send(Array.from(e.dataTransfer.files));
  };

  const pick = (target: { slug: string; kind: CollectionFileKind } | null) => {
    replacing.current = target;
    if (picker.current) {
      picker.current.accept = target ? `.${target.kind}` : ".html,.htm,.pagefly";
      picker.current.multiple = !target;
      picker.current.click();
    }
  };

  /* ---- pages ---- */

  const pageCall = async (key: string, init: RequestInit, query = "") => {
    setBusyPage(key);
    setPageError(null);
    const res = await api<{ set: CollectionSetRecord }>(
      `/api/admin/collection-pages/${set.id}/pages${query}`,
      init,
    );
    setBusyPage(null);
    if (res.ok) setSet(res.set);
    else setPageError(res.error);
    return res.ok;
  };

  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const addPage = async () => {
    if (!newLabel.trim()) return;
    if (await pageCall("new", { method: "POST", body: JSON.stringify({ label: newLabel }) })) {
      setNewLabel("");
      setAdding(false);
    }
  };

  const movePage = (at: number, by: -1 | 1) => {
    const ids = set.pages.map((p) => p.id);
    const to = at + by;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    setSet({ ...set, pages: ids.map((id) => set.pages.find((p) => p.id === id)!) });
    void pageCall(ids[to], { method: "PUT", body: JSON.stringify({ ids }) });
  };

  const removePage = (page: CollectionPageMeta) => {
    if (!window.confirm(`Delete the “${page.label}” page and its files?`)) return;
    void pageCall(page.id, { method: "DELETE" }, `?page=${page.id}`);
  };

  const removeSet = async () => {
    if (!window.confirm(`Delete “${set.name}” and all ${set.pages.length} pages? This cannot be undone.`)) return;
    const res = await api(`/api/admin/collection-pages/${set.id}`, { method: "DELETE" });
    if (res.ok) router.push("/design/admin/collections?tab=sets");
    else setError(res.error);
  };

  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      {/* the set at a glance: back, where it is shown, its files, the public page */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-pf-border pb-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link
            href="/design/admin/collections?tab=sets"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-pf-muted transition-colors hover:text-pf-text"
          >
            <Icon name="ArrowLeft" size={14} />
            Tất cả bộ
          </Link>
          <StateMark visibility={set.visibility} />
          <span className={`text-[12.5px] ${set.access === "paid" ? "text-pf-warn" : "text-pf-muted"}`}>
            {set.access === "paid" ? `Trả phí · ${formatPrice(set.priceCents) ?? "chưa có giá"}` : "Tải miễn phí"}
          </span>
          <span className={`text-[12.5px] text-pf-muted ${MONO}`}>
            {set.pages.length} trang · {previewable}/{set.pages.length} preview ·{" "}
            <span className={downloadable < set.pages.length ? "text-pf-warn" : ""}>{downloadable}/{set.pages.length} .pagefly</span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/collection-pages/${set.slug}`}
            target="_blank"
            className="inline-flex h-8 items-center gap-1.5 rounded-pf-md border border-pf-border px-3 text-[12.5px] font-semibold text-pf-body transition-colors hover:border-pf-border-hi hover:text-pf-text"
          >
            <Icon name="ArrowUpRight" size={13} />
            {set.visibility === "hidden" ? "Xem trước" : "Trang công khai"}
          </Link>
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
        {/* ============================ PAGES ============================ */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragging(false);
          }}
          onDrop={onDrop}
          className="grid min-w-0 gap-3 [&>*]:min-w-0"
        >
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="grid gap-0.5">
              <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-pf-text">
                Trang <span className={`ml-1 text-pf-faint ${MONO}`}>{set.pages.length}</span>
              </h2>
              <p className="text-[12.5px] text-pf-faint">Thứ tự ở đây là thứ tự trên trang công khai.</p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" icon="Plus" size="sm" onClick={() => setAdding(true)}>
                Trang mới
              </Button>
              <Button icon="Upload" size="sm" onClick={() => pick(null)}>
                Thêm file
              </Button>
            </div>
          </div>

          <input
            ref={picker}
            type="file"
            multiple
            accept=".html,.htm,.pagefly"
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void send(files, replacing.current ?? undefined);
            }}
          />

          <button
            type="button"
            onClick={() => pick(null)}
            className={`flex w-full min-w-0 items-center gap-4 rounded-pf-card border border-dashed px-4 py-4 text-left transition-colors sm:px-5 ${
              dragging
                ? "border-pf-primary-hi bg-pf-primary/10"
                : "border-pf-border hover:border-pf-border-hi hover:bg-pf-card"
            }`}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-pf-md bg-pf-primary/15 text-pf-primary-hi">
              <Icon name="Upload" size={18} />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-[13.5px] font-semibold text-pf-text">Thả file .html và .pagefly vào đây, hoặc bấm để chọn</span>
              <span className="text-[12px] text-pf-faint">
                Mỗi file tự tìm trang của nó: theo tên file, tên trang trong .pagefly, hoặc title của .html. Không khớp trang nào thì thành trang mới.
                Vào nhầm trang? Thả file vào ô của trang đó. Tối đa 4 MB mỗi file.
              </span>
            </span>
          </button>

          {adding && (
            <Panel className="flex flex-wrap items-center gap-2 p-3">
              <input
                autoFocus
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void addPage();
                  if (e.key === "Escape") setAdding(false);
                }}
                placeholder="Page name, e.g. Home"
                className={`${FIELD} min-w-0 flex-1`}
              />
              <Button size="sm" onClick={() => void addPage()} disabled={!newLabel.trim() || busyPage === "new"}>
                {busyPage === "new" ? "Adding…" : "Add page"}
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <p className="basis-full text-[12px] text-pf-faint">
                Then drop its .html and .pagefly into the two boxes on the page — any file name works there.
              </p>
            </Panel>
          )}

          {uploads.length > 0 && (
            <Panel className="grid gap-1 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-pf-text">Đang tải lên</span>
                <button
                  type="button"
                  onClick={() => setUploads((u) => u.filter((x) => x.state === "sending" || x.state === "waiting"))}
                  className="text-[12px] text-pf-faint hover:text-pf-text"
                >
                  Xoá danh sách
                </button>
              </div>
              {uploads.map((u) => (
                <div key={u.key} className="flex items-center gap-2 text-[12.5px]">
                  <Icon
                    name={u.state === "done" ? "CircleCheck" : u.state === "failed" ? "CircleAlert" : "Loader"}
                    size={13}
                    className={
                      u.state === "done"
                        ? "text-pf-success"
                        : u.state === "failed"
                          ? "text-pf-danger"
                          : "animate-spin text-pf-faint"
                    }
                  />
                  <span className="truncate text-pf-body">{u.name}</span>
                  {u.to && <span className="shrink-0 font-semibold text-pf-text">{u.to}</span>}
                  <span className={`ml-auto shrink-0 ${u.state === "failed" ? "text-pf-danger" : "text-pf-faint"}`}>
                    {u.state === "failed" ? u.error : u.state === "done" ? "Xong" : u.state === "sending" ? "Đang tải…" : "Chờ"}
                  </span>
                </div>
              ))}
            </Panel>
          )}

          {pageError && (
            <p role="alert" className="text-[13px] text-pf-danger">
              {pageError}
            </p>
          )}

          <ul className="grid gap-2">
            {set.pages.map((page, at) => (
              <PageRow
                key={page.id}
                at={at}
                setSlug={set.slug}
                page={page}
                first={at === 0}
                last={at === set.pages.length - 1}
                busy={busyPage === page.id}
                free={set.access === "free"}
                onMove={(by) => movePage(at, by)}
                onDelete={() => removePage(page)}
                onReplace={(kind) => pick({ slug: page.slug, kind })}
                onDropFile={(kind, files) => void send(files.slice(0, 1), { slug: page.slug, kind })}
                onSave={(patch) =>
                  pageCall(page.id, {
                    method: "PATCH",
                    body: JSON.stringify({
                      page: page.id,
                      slug: page.slug,
                      label: page.label,
                      blurb: page.blurb,
                      ...patch,
                    }),
                  })
                }
              />
            ))}
          </ul>
        </section>

        {/* =========================== SETTINGS =========================== */}
        <aside className="lg:sticky lg:top-4">
          <Panel className="grid gap-4 p-4">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-pf-text">Cài đặt bộ</h2>

            <label className="grid gap-1.5">
              <span className={LABEL}>Tên</span>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={FIELD}
              />
            </label>

            <label className="grid gap-1.5">
              <span className={LABEL}>URL</span>
              <div className="flex items-center rounded-pf-md border border-pf-border bg-pf-bg-deep focus-within:border-pf-primary-hi">
                <span className={`shrink-0 pl-3 text-[12px] text-pf-faint ${MONO}`}>/collection-pages/</span>
                <input
                  value={draft.slug}
                  onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })}
                  onBlur={() => setDraft((d) => ({ ...d, slug: slugify(d.slug) || d.slug }))}
                  className={`min-w-0 flex-1 bg-transparent py-2 pr-3 text-[12.5px] text-pf-text outline-none ${MONO}`}
                />
              </div>
            </label>

            <label className="grid gap-1.5">
              <span className={LABEL}>Mô tả</span>
              <textarea
                value={draft.blurb}
                onChange={(e) => setDraft({ ...draft, blurb: e.target.value })}
                rows={3}
                maxLength={300}
                placeholder="Một dòng mô tả phong cách — hiện dưới tên bộ."
                className={`${FIELD} resize-y`}
              />
            </label>

            <div className="grid gap-1.5">
              <span className={LABEL}>Hiển thị</span>
              <Segmented
                label="Visibility"
                value={draft.visibility}
                onChange={(v) => setDraft({ ...draft, visibility: v })}
                options={[
                  { id: "visible", label: "Live" },
                  { id: "preview", label: "Preview" },
                  { id: "hidden", label: "Ẩn" },
                ]}
              />
              <p className="text-[12px] text-pf-faint">
                {draft.visibility === "hidden"
                  ? "Chỉ admin mở được — dùng Xem trước để kiểm tra."
                  : previewable === 0
                    ? "Đang bật, nhưng chưa trang nào có preview nên chưa hiện."
                    : draft.visibility === "preview"
                      ? "Chỉ hiện ở /collection-pages-preview, không ở /collection-pages."
                      : "Hiện ở /collection-pages cho mọi người."}
              </p>
            </div>

            <div className="grid gap-1.5">
              <span className={LABEL}>Quyền tải</span>
              <Segmented
                label="Access"
                value={draft.access}
                onChange={(v) => setDraft({ ...draft, access: v })}
                options={[
                  { id: "free", label: "Miễn phí" },
                  { id: "paid", label: "Trả phí" },
                ]}
              />
              <p className="text-[12px] text-pf-faint">
                {draft.access === "free"
                  ? "Ai cũng tải được từng trang và cả bộ."
                  : "Preview vẫn xem được; file bị giữ lại, nút tải dẫn tới trang thanh toán."}
              </p>
            </div>

            {draft.access === "paid" && (
              <>
                <label className="grid gap-1.5">
                  <span className={LABEL}>Giá (USD)</span>
                  <div className="flex items-center rounded-pf-md border border-pf-border bg-pf-bg-deep focus-within:border-pf-primary-hi">
                    <span className="pl-3 text-[13px] text-pf-faint">$</span>
                    <input
                      inputMode="decimal"
                      value={draft.price}
                      onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/[^0-9.]/g, "") })}
                      placeholder="29"
                      className="min-w-0 flex-1 bg-transparent px-2 py-2 text-[13px] text-pf-text outline-none"
                    />
                  </div>
                </label>
                <p className="text-[12px] text-pf-faint">
                  Người mua điền form thanh toán (store, tên, email). Đơn hiện ở tab Orders của Collection pages để bạn xác nhận qua email.
                </p>
              </>
            )}

            {error && (
              <p role="alert" className="text-[13px] text-pf-danger">
                {error}
              </p>
            )}

            <div className="flex items-center gap-2">
              <Button onClick={() => void save()} disabled={!dirty || saving} className="flex-1">
                {saving ? "Đang lưu…" : saved ? "Đã lưu" : "Lưu thay đổi"}
              </Button>
              {dirty && !saving && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setDraft({ ...settingsOf(set), price: toPrice(set.priceCents) });
                    setError(null);
                  }}
                >
                  Huỷ
                </Button>
              )}
            </div>
          </Panel>

          <div className="mt-3 flex justify-end">
            <Button variant="danger" size="sm" icon="Trash2" onClick={() => void removeSet()}>
              Xoá bộ
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ==========================================================================
   ONE PAGE: its preview, its words, its two files.

   The words save when the field is left, not on a button: there are seven of
   these, and a Save per row is seven chances to forget one. Each file shows
   its size, or says it is missing and what that costs — no preview means the
   page is not shown, no .pagefly means it cannot be downloaded.
   ========================================================================== */
function PageRow({
  at,
  setSlug,
  page,
  first,
  last,
  busy,
  free,
  onMove,
  onDelete,
  onReplace,
  onDropFile,
  onSave,
}: {
  at: number;
  setSlug: string;
  page: CollectionPageMeta;
  first: boolean;
  last: boolean;
  busy: boolean;
  free: boolean;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onReplace: (kind: CollectionFileKind) => void;
  onDropFile: (kind: CollectionFileKind, files: File[]) => void;
  onSave: (patch: Partial<Pick<CollectionPageMeta, "label" | "slug" | "blurb">>) => Promise<boolean>;
}) {
  const [label, setLabel] = useState(page.label);
  const [blurb, setBlurb] = useState(page.blurb);
  const [slug, setPageSlug] = useState(page.slug);
  const html = page.htmlSize !== null ? collectionFileUrl(setSlug, page.slug, "html", page.updatedAt) : null;

  const commit = async (patch: Partial<Pick<CollectionPageMeta, "label" | "slug" | "blurb">>) => {
    const ok = await onSave(patch);
    /* A refused edit goes back to what is stored, so the field never shows a
       value the page does not have. */
    if (!ok) {
      setLabel(page.label);
      setBlurb(page.blurb);
      setPageSlug(page.slug);
    }
  };

  return (
    <li className="min-w-0">
      <Panel className={`flex min-w-0 gap-3 p-3 transition-opacity ${busy ? "opacity-60" : ""}`}>
        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={first}
            aria-label={`Move ${page.label} up`}
            className="grid size-7 place-items-center rounded-pf-sm text-pf-faint transition-colors hover:bg-pf-card-hi hover:text-pf-text disabled:opacity-30"
          >
            <Icon name="ArrowUp" size={14} />
          </button>
          <span className={`text-[11px] text-pf-faint ${MONO}`}>{String(at + 1).padStart(2, "0")}</span>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={last}
            aria-label={`Move ${page.label} down`}
            className="grid size-7 place-items-center rounded-pf-sm text-pf-faint transition-colors hover:bg-pf-card-hi hover:text-pf-text disabled:opacity-30"
          >
            <Icon name="ArrowDown" size={14} />
          </button>
        </div>

        {html ? (
          <a
            href={html}
            target="_blank"
            rel="noreferrer"
            title="Open the preview full size"
            className="group relative hidden aspect-[3/4] w-[88px] shrink-0 overflow-hidden rounded-pf-md border border-pf-border sm:block"
          >
            <PageThumb
              set={{ id: setSlug, name: "", blurb: "", pages: [] }}
              page={{ slug: page.slug, label: page.label, blurb: page.blurb, src: html }}
              lazy
            />
            <span className="absolute inset-0 grid place-items-center bg-pf-bg/60 opacity-0 transition-opacity group-hover:opacity-100">
              <Icon name="Maximize" size={16} className="text-pf-text" />
            </span>
          </a>
        ) : (
          <button
            type="button"
            onClick={() => onReplace("html")}
            /* The empty preview is a drop target too — it is where the eye
               goes looking for "put the page here". */
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const files = Array.from(e.dataTransfer.files);
              if (files.length) onDropFile("html", files);
            }}
            className="hidden aspect-[3/4] w-[88px] shrink-0 place-items-center rounded-pf-md border border-dashed border-pf-border px-2 text-center text-[11px] text-pf-faint transition-colors hover:border-pf-border-hi hover:text-pf-text sm:grid"
          >
            Thêm .html
          </button>
        )}

        <div className="grid min-w-0 flex-1 content-start gap-2">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onBlur={() => label.trim() !== page.label && void commit({ label: label.trim() })}
              aria-label="Page name"
              className={`${FIELD} font-semibold`}
            />
            <div className="flex items-center rounded-pf-md border border-pf-border bg-pf-bg-deep focus-within:border-pf-primary-hi">
              <span className={`shrink-0 pl-3 text-[12px] text-pf-faint ${MONO}`}>/</span>
              <input
                value={slug}
                onChange={(e) => setPageSlug(e.target.value.toLowerCase())}
                onBlur={() => {
                  const next = slugify(slug);
                  setPageSlug(next || page.slug);
                  if (next && next !== page.slug) void commit({ slug: next });
                }}
                aria-label="Page URL"
                className={`min-w-0 flex-1 bg-transparent py-2 pl-1 pr-3 text-[12.5px] text-pf-body outline-none ${MONO}`}
              />
            </div>
          </div>
          <input
            value={blurb}
            onChange={(e) => setBlurb(e.target.value)}
            onBlur={() => blurb.trim() !== page.blurb && void commit({ blurb: blurb.trim() })}
            placeholder="Một dòng dưới thẻ: trang này để làm gì"
            aria-label="Page description"
            className={FIELD}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <FileZone
              kind="html"
              size={page.htmlSize}
              missing="chưa có thì trang không hiện"
              onPick={() => onReplace("html")}
              onDrop={(files) => onDropFile("html", files)}
            />
            <FileZone
              kind="pagefly"
              size={page.pageflySize}
              missing={free ? "chưa có gì để tải" : "chưa có file cho người mua"}
              onPick={() => onReplace("pagefly")}
              onDrop={(files) => onDropFile("pagefly", files)}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${page.label}`}
          className="grid size-8 shrink-0 place-items-center self-start rounded-pf-md text-pf-faint transition-colors hover:bg-pf-danger/10 hover:text-pf-danger"
        >
          <Icon name="Trash2" size={14} />
        </button>
      </Panel>
    </li>
  );
}

/* ==========================================================================
   ONE FILE OF ONE PAGE — a box it can be dropped into.

   THE BOX DECIDES WHERE THE FILE GOES, NOT ITS NAME. Dropping on the list
   pairs files by name; dropping here attaches the file to this page whatever
   it is called, because an export named `export-pages-2026-9-28.pagefly` and a
   preview named `velvetcrypt-home.html` are the same page and nothing in their
   names says so. The drop stops here, so the list does not also take it.
   ========================================================================== */
function FileZone({
  kind,
  size,
  missing,
  onPick,
  onDrop,
}: {
  kind: CollectionFileKind;
  size: number | null;
  /** what a missing file costs */
  missing: string;
  onPick: () => void;
  onDrop: (files: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  const has = size !== null;
  const name = kind === "html" ? "HTML preview" : ".pagefly";

  return (
    <button
      type="button"
      onClick={onPick}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onDrop(files);
      }}
      title={has ? `Drop or choose a file to replace the ${name}` : `Drop or choose the ${name}`}
      className={`flex min-w-0 items-center gap-2.5 rounded-pf-md border px-3 py-2 text-left transition-colors ${
        over
          ? "border-pf-primary-hi bg-pf-primary/15"
          : has
            ? "border-pf-border bg-pf-bg-deep hover:border-pf-border-hi"
            : "border-dashed border-pf-warn/50 bg-pf-warn/5 hover:bg-pf-warn/10"
      }`}
    >
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-pf-sm ${
          has ? "bg-pf-success/10 text-pf-success" : "bg-pf-warn/10 text-pf-warn"
        }`}
      >
        <Icon name={over ? "Upload" : has ? (kind === "html" ? "FileText" : "Package") : "Upload"} size={15} />
      </span>
      <span className="min-w-0">
        <span className="block text-[12.5px] font-semibold text-pf-text">
          {name}
          {has && <span className={`ml-1.5 font-normal text-pf-faint ${MONO}`}>{formatBytes(size)}</span>}
        </span>
        <span className={`block truncate text-[11.5px] ${has ? "text-pf-faint" : "text-pf-warn"}`}>
          {over ? "Thả để tải lên" : has ? "Thả file mới để thay" : `Thả .${kind} vào đây · ${missing}`}
        </span>
      </span>
    </button>
  );
}

/** A field's name in the settings: sentence case, quiet. */
const LABEL = "text-[12px] font-medium text-pf-muted";

/** Where the set is shown: a dot and a word, as on the list of sets. */
function StateMark({ visibility }: { visibility: CollectionSetRecord["visibility"] }) {
  const [dot, text, cls] =
    visibility === "visible" ? ["bg-pf-success", "Live", "text-pf-success"] : visibility === "preview" ? ["bg-pf-primary-hi", "Preview", "text-pf-primary-hi"] : ["bg-pf-faint", "Ẩn", "text-pf-faint"];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium ${cls}`}>
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
      {text}
    </span>
  );
}
