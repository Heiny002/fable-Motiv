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
  done_at: string | null;
}

function when(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${time}`;
}

function NoteRow({
  n,
  admin,
  onToggle,
  onRemove,
}: {
  n: Note;
  admin: boolean;
  onToggle: (n: Note) => void;
  onRemove: (id: string) => void;
}) {
  const done = !!n.done_at;
  return (
    <li className={`flex items-start gap-2.5 rounded-2xl p-3 ${done ? "bg-slate-50/60" : "bg-slate-50"}`}>
      <button
        onClick={() => onToggle(n)}
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 text-[11px] font-bold ${
          done ? "border-brand-500 bg-brand-500 text-white" : "border-slate-300 text-transparent"
        }`}
        aria-label={done ? "Mark not done" : "Mark done"}
      >
        ✓
      </button>
      <div className="min-w-0 flex-1">
        <p className={`whitespace-pre-wrap text-[14px] ${done ? "text-slate-400 line-through" : "text-slate-800"}`}>
          {n.body}
        </p>
        <p className="mt-1.5 text-[11px] text-slate-400">
          {admin && <span className="font-semibold text-slate-500">{n.author_name} · </span>}
          {pageLabel(n.page)} · {when(n.created_at)}
        </p>
      </div>
      <button
        onClick={() => onRemove(n.id)}
        className="shrink-0 px-1 text-slate-300 hover:text-red-500"
        aria-label="Delete note"
      >
        ✕
      </button>
    </li>
  );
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
  const [showDone, setShowDone] = useState(false);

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

  async function toggleDone(n: Note) {
    const done = !n.done_at;
    const stamp = done ? new Date().toISOString() : null;
    setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, done_at: stamp } : x)));
    try {
      const r = await fetch(`/api/v1/notes/${n.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done }),
      });
      if (!r.ok) load();
    } catch {
      load();
    }
  }

  async function remove(id: string) {
    setNotes((list) => list.filter((n) => n.id !== id));
    await fetch(`/api/v1/notes/${id}`, { method: "DELETE" }).catch(() => load());
  }

  const openNotes = notes.filter((n) => !n.done_at);
  const doneNotes = notes.filter((n) => n.done_at);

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
            {admin ? "All open notes" : "Your open notes"} ({openNotes.length})
          </h3>
          {openNotes.length === 0 && <p className="text-xs text-slate-400">Nothing open.</p>}
          <ul className="space-y-2">
            {openNotes.map((n) => (
              <NoteRow key={n.id} n={n} admin={admin} onToggle={toggleDone} onRemove={remove} />
            ))}
          </ul>

          {doneNotes.length > 0 && (
            <>
              <button
                onClick={() => setShowDone((v) => !v)}
                className="mt-4 mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
              >
                {showDone ? "▾" : "▸"} Done ({doneNotes.length})
              </button>
              {showDone && (
                <ul className="space-y-2">
                  {doneNotes.map((n) => (
                    <NoteRow key={n.id} n={n} admin={admin} onToggle={toggleDone} onRemove={remove} />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});

export default NotesOverlay;
