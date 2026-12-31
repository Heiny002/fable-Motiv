"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { normalizeAppPassword } from "@/lib/calendar/appPassword";

interface Connection {
  account: string;
  status: "active" | "expired";
  defaultCalendar: string | null;
  calendars: Array<{ url: string; name: string; writable: boolean }>;
}

async function call(method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch("/api/v1/calendar", {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return null;
    const d = await res.json().catch(() => ({}));
    return d.error ?? "Something went wrong. Please try again.";
  } catch {
    return "Couldn't reach the server. Check your connection and try again.";
  }
}

function ConnectForm({ account: initial }: { account: string }) {
  const router = useRouter();
  const [account, setAccount] = useState(initial);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Checked here first so a real Apple password never even leaves the phone.
    if (!normalizeAppPassword(password)) {
      setError(
        "That doesn't look like an app-specific password. Don't use your normal Apple password; the one you need looks like abcd-efgh-ijkl-mnop."
      );
      return;
    }
    setBusy(true);
    setError("");
    const problem = await call("POST", { account, password });
    setBusy(false);
    if (problem) return setError(problem);
    setPassword("");
    router.refresh();
  }

  const input =
    "mt-1.5 h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200";

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-4 shadow-sm">
      <ol className="list-decimal space-y-2 pl-5 text-[14px] leading-relaxed text-slate-700">
        <li>
          Go to{" "}
          <a
            href="https://account.apple.com"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-brand-700 underline underline-offset-2"
          >
            account.apple.com
          </a>{" "}
          and sign in.
        </li>
        <li>Under Sign-In and Security, open App-Specific Passwords.</li>
        <li>Create one, name it Motiv, and copy the password it shows you.</li>
      </ol>
      <label className="block text-sm font-semibold">
        Apple Account email
        <input
          type="email"
          name="apple-account"
          autoComplete="off"
          autoCapitalize="none"
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          required
          className={`${input} font-normal`}
        />
      </label>
      <label className="block text-sm font-semibold">
        App-specific password
        <input
          type="password"
          name="apple-app-password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="abcd-efgh-ijkl-mnop"
          required
          className={`${input} font-normal`}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-xl bg-brand-600 py-3.5 font-semibold text-white disabled:opacity-60"
      >
        {busy ? "Connecting to Apple…" : "Connect"}
      </button>
      <div className="space-y-2 border-t border-slate-100 pt-3 text-[13px] leading-relaxed text-slate-600">
        <p>
          Your coach will see every calendar in this account, including titles, places, people and notes. The parts it
          uses are sent to the AI that powers it and can appear in your chat history.
        </p>
        <p>
          Apple&apos;s app-specific passwords also work for iCloud mail and contacts. Motiv only ever uses yours for
          calendars, stores it encrypted, and deletes it when you disconnect. You can cancel it at account.apple.com
          anytime.
        </p>
      </div>
    </form>
  );
}

function Connected({ connection }: { connection: Connection }) {
  const router = useRouter();
  const [chosen, setChosen] = useState(connection.defaultCalendar ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const writable = connection.calendars.filter((c) => c.writable);

  async function choose(url: string) {
    const before = chosen;
    setChosen(url);
    const problem = await call("PATCH", { default_calendar: url });
    if (problem) setChosen(before);
    setNote(problem ?? "Saved");
  }

  async function disconnect() {
    setBusy(true);
    const problem = await call("DELETE");
    setBusy(false);
    if (problem) return setNote(problem);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-[15px] font-semibold">Apple Calendar connected</p>
        <p className="break-all text-sm text-slate-500">{connection.account}</p>
        <p className="mt-3 text-sm text-slate-600">
          Your coach can see: {connection.calendars.map((c) => c.name).join(", ")}
        </p>
      </section>

      {writable.length > 0 && (
        <label className="block rounded-2xl bg-white p-4 text-[15px] font-semibold shadow-sm">
          Add new events to
          <select
            value={chosen}
            onChange={(e) => choose(e.target.value)}
            className="mt-2 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-normal"
          >
            {writable.map((c) => (
              <option key={c.url} value={c.url}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p role="status" className="min-h-5 text-center text-sm font-medium text-slate-600">
        {note}
      </p>

      {confirming ? (
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm leading-relaxed text-slate-700">
            Motiv will delete the saved password. Events already on your calendar stay, and so does anything mentioned
            in past chats. To cancel the password itself, remove it at account.apple.com.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => setConfirming(false)} className="rounded-xl border border-slate-200 py-3 text-sm font-semibold">
              Keep connected
            </button>
            <button
              onClick={disconnect}
              disabled={busy}
              className="rounded-xl bg-red-600 py-3 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? "Disconnecting…" : "Disconnect"}
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setConfirming(true)}
          className="w-full rounded-2xl border border-red-200 bg-white py-3.5 text-sm font-semibold text-red-600"
        >
          Disconnect
        </button>
      )}
    </div>
  );
}

export default function CalendarSettings({ connection }: { connection: Connection | null }) {
  if (connection?.status === "active") return <Connected connection={connection} />;
  return (
    <>
      {connection && (
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800">
          Apple stopped accepting the saved password. Create a new one to reconnect.
        </p>
      )}
      <ConnectForm account={connection?.account ?? ""} />
    </>
  );
}
