"use client";

import { useEffect, useState } from "react";
import { Button } from "../../ui";

/* Stop email — the stores this upsell never sends to again. One panel for
   every section; the list is read from and saved to /api/admin/stoplist. */

type Entry = { store_domain: string; note: string | null; added_by: string | null; added_at: string };

const field =
  "w-full rounded-pf-md border border-pf-border bg-pf-bg-deep px-3 py-2 text-[12px] text-pf-text outline-none transition-colors placeholder:text-pf-faint focus:border-pf-primary-hi";

export function StopList({ section, what }: { section: string; what: string }) {
  const [list, setList] = useState<Entry[] | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function call(method: "POST" | "DELETE", body: object) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/stoplist", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section, ...body }),
      });
      const r = (await res.json().catch(() => null)) as { ok: boolean; error?: string; list?: Entry[]; added?: string[]; invalid?: string[] } | null;
      if (!r?.ok) throw new Error(r?.error ?? "Có lỗi, thử lại.");
      if (r.list) setList(r.list);
      return r;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let live = true;
    fetch(`/api/admin/stoplist?section=${section}`)
      .then((res) => res.json())
      .then((r: { ok: boolean; error?: string; list?: Entry[] }) => {
        if (!live) return;
        if (r.ok && r.list) setList(r.list);
        else setMsg({ ok: false, text: r.error ?? "Không tải được danh sách." });
      })
      .catch(() => live && setMsg({ ok: false, text: "Không tải được danh sách." }));
    return () => {
      live = false;
    };
  }, [section]);

  async function add() {
    if (!text.trim()) return;
    const r = await call("POST", { domains: text, note });
    if (!r) return;
    setText("");
    setNote("");
    const bad = r.invalid?.length ? ` Không phải domain, bỏ qua: ${r.invalid.join(", ")}` : "";
    setMsg({ ok: !r.invalid?.length, text: `Đã thêm ${r.added?.length ?? 0} store.${bad}` });
  }

  const shown = (list ?? []).filter((e) => !find.trim() || e.store_domain.includes(find.trim().toLowerCase()));

  return (
    <section className="grid gap-3 rounded-pf-card border border-pf-border bg-pf-card p-4 text-[12.5px] text-pf-body">
      <div className="grid gap-0.5">
        <h3 className="text-[13px] font-semibold text-pf-text">
          Stop email {list && <span className="font-normal text-pf-muted">· {list.length} store</span>}
        </h3>
        <p className="text-[12px] text-pf-muted">
          Store trong danh sách này sẽ không được {what} nữa: không được lấy vào, và tin đã duyệt mà chưa gửi cũng bị bỏ qua. Chỉ áp dụng cho mục này. Nhập domain .myshopify.com.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1fr_220px_auto] sm:items-start">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          spellCheck={false}
          placeholder={"store-a.myshopify.com\nstore-b.myshopify.com"}
          className={`${field} resize-y font-mono`}
        />
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lý do (không bắt buộc)" className={field} />
        <Button size="sm" icon="X" disabled={busy || !text.trim()} onClick={() => void add()}>
          Thêm vào Stop
        </Button>
      </div>
      {msg && <p className={`text-[12px] ${msg.ok ? "text-pf-success" : "text-pf-danger"}`}>{msg.text}</p>}

      {list === null ? (
        <p className="text-[12px] text-pf-faint">Đang tải…</p>
      ) : list.length === 0 ? (
        <p className="text-[12px] text-pf-faint">Chưa có store nào.</p>
      ) : (
        <div className="grid gap-2">
          {list.length > 8 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Tìm store…" className={`${field} max-w-xs`} />}
          <div className="max-h-[360px] overflow-y-auto rounded-pf-md border border-pf-border">
            <table className="w-full text-left text-[12px]">
              <thead className="sticky top-0 bg-pf-card text-pf-faint">
                <tr>
                  <th className="px-3 py-2 font-medium">Store</th>
                  <th className="px-3 py-2 font-medium">Lý do</th>
                  <th className="px-3 py-2 font-medium">Thêm bởi</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.store_domain} className="border-t border-pf-border">
                    <td className="px-3 py-2 font-mono text-pf-text">{e.store_domain}</td>
                    <td className="px-3 py-2 text-pf-muted">{e.note ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-pf-muted">
                      {e.added_by ?? "—"} · {e.added_at.slice(0, 10)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void call("DELETE", { domain: e.store_domain })}
                        className="text-[12px] text-pf-muted hover:text-pf-danger"
                      >
                        Bỏ khỏi Stop
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
