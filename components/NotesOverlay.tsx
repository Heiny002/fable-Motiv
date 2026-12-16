"use client";

import { forwardRef, useCallback, useEffect, useState } from "react";
import { pageLabel } from "@/lib/pages";

interface Note {
  id: string;
  user_id: string;
  author_name: string;
  page: string;
  body: string;
  created_at: string;
}

function when(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${time}`;
}

/**
 * Always mounted, hidden with opacity rather than unmounted: iOS only raises the
 * keyboard when focus() runs synchronously inside the user's tap, so the tab
 * bar focuses this textarea (via the forwarded ref) in the same click handler
 * that opens the overlay. A textarea created after the tap couldn't be focused.
 */
const NotesOverlay = forwardRef<
  HTMLTextAreaElement,
  { open: boolean; page: string; onClose: () => void }
>(function NotesOverlay({ open, page, onClose }, ref) {
  const [text, setText] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [admin, setAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/v1/notes");
      if (!r.ok) return;
      const d = await r.json();
      setNotes(d.notes ?? []);
      setAdmin(!!d.admin);
    } catch {
      /* keep what we have */
    }
  }, []);

  useEffect(() => {
    if (open) {
      setError("");
      load();
    }
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function save() {
    const body = text.trim();
    if (!body || saving) return;
    setSaving(true);
    setError("");
    try {
      const r = await fetch("/api/v1/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, page }),
      });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error ?? "Couldn't save — try again");
        return;
      }
      setText("");
      setNotes((list) => [d.note, ...list]);
      setFlash(true);
      setTimeout(() => setFlash(false), 1500);
    } catch {
      setError("Network error — try again");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    setNotes((list) => list.filter((n) => n.id !== id));
    await fetch(`/api/v1/notes/${id}`, { method: "DELETE" }).catch(() => load());
  }

  return (
    <div
      className={`fixed inset-0 z-[70] transition-opacity duration-150 ${
        open ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
      aria-hidden={!open}
    >
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      {/* Anchored to the top so the iOS keyboard never covers the text box. */}
      <div className="relative mx-3 mt-3 flex max-h-[calc(100dvh-1.5rem)] max-w-md flex-col rounded-3xl bg-white shadow-2xl sm:mx-auto">
        <div className="flex items-center justify-between px-4 pt-4">
          <div>
            <h2 className="text-[16px] font-extrabold">📝 Note</h2>
            <p className="text-[11px] text-slate-400">Bug or change request · tagged “{pageLabel(page)}”</p>
          </div>
          <button onClick={onClose} className="px-2 py-1 text-sm font-medium text-slate-400" aria-label="Close">
            Close
          </button>
        </div>

        <div className="px-4 pt-3">
          <textarea
            ref={ref}
            value={text}
            onChange={(e) => setText(e.target.value)}
            tabIndex={open ? 0 : -1}
            rows={4}
            maxLength={5000}
            placeholder="What's broken, or what should change?"
            className="w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-[15px] outline-none focus:border-brand-500"
          />
          {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
          <button
            onClick={save}
            disabled={saving || !text.trim()}
            className="mt-2 w-full rounded-2xl bg-brand-600 py-3 text-[15px] font-semibold text-white disabled:opacity-40"
          >
            {flash ? "Saved ✓" : saving ? "Saving…" : "Save note"}
          </button>
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {admin ? `All notes (${notes.length})` : `Your notes (${notes.length})`}
          </h3>
          {notes.length === 0 && <p className="text-xs text-slate-400">Nothing yet.</p>}
          <ul className="space-y-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-2xl bg-slate-50 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="whitespace-pre-wrap text-[14px] text-slate-800">{n.body}</p>
                  <button
                    onClick={() => remove(n.id)}
                    className="shrink-0 px-1 text-slate-300 hover:text-red-500"
                    aria-label="Delete note"
                  >
                    ✕
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  {admin && <span className="font-semibold text-slate-500">{n.author_name} · </span>}
                  {pageLabel(n.page)} · {when(n.created_at)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
});

export default NotesOverlay;
