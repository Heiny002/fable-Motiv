"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import NotesOverlay from "./NotesOverlay";

const TABS = [
  { href: "/chat", label: "Coach", icon: "💬" },
  { href: "/today", label: "Check-in", icon: "✅" },
  { href: "/dashboard", label: "Goals", icon: "🎯" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
];

export default function TabBar() {
  const pathname = usePathname();
  const [notesOpen, setNotesOpen] = useState(false);
  // The page the user was on when they tapped Notes — this is what the note is tagged with.
  const [notePage, setNotePage] = useState("/");
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Arriving from a "new note" push (?notes=1): show the overlay. No keyboard
  // here — that needs a tap — which is right, since the admin came to read.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("notes") !== "1") return;
    params.delete("notes");
    const rest = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setNotePage(window.location.pathname);
    setNotesOpen(true);
  }, []);

  function openNotes() {
    setNotePage(pathname);
    setNotesOpen(true);
    // Must run synchronously inside the tap, or iOS won't raise the keyboard.
    textRef.current?.focus();
  }

  const closeNotes = useCallback(() => {
    textRef.current?.blur();
    setNotesOpen(false);
  }, []);

  return (
    <>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-md">
          {TABS.map((tab) => {
            const active = !notesOpen && pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
                  active ? "text-brand-600" : "text-slate-400"
                }`}
              >
                <span className="text-xl leading-none">{tab.icon}</span>
                {tab.label}
              </Link>
            );
          })}
          <button
            onClick={notesOpen ? closeNotes : openNotes}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
              notesOpen ? "text-brand-600" : "text-slate-400"
            }`}
            aria-label="Notes"
          >
            <span className="text-xl leading-none">📝</span>
            Notes
          </button>
        </div>
      </nav>
      <NotesOverlay ref={textRef} open={notesOpen} page={notePage} onClose={closeNotes} />
    </>
  );
}
