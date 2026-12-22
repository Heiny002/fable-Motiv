"use client";

import { useState } from "react";

export default function CopyEmails({ label, emails }: { label: string; emails: string[] }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(emails.join(", "));
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button
      onClick={copy}
      disabled={emails.length === 0}
      className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700 active:scale-[0.99] disabled:opacity-40"
    >
      {state === "copied" ? `Copied ${emails.length}` : state === "failed" ? "Couldn't copy" : label}
    </button>
  );
}
