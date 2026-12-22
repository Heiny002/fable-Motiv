"use client";

import { useEffect, useRef, useState } from "react";

const RELEASES = [
  { id: "beta", name: "Beta", blurb: "Try it early, rough edges included" },
  { id: "v1", name: "V1", blurb: "The finished public release" },
] as const;

type Field = "email" | "release" | null;

const NO_JS_ERRORS: Record<string, string> = {
  invalid: "Enter a valid email address and pick at least one release.",
  error: "Something went wrong. Please try again.",
};

/** `result` is set when the form was posted without JavaScript and the server redirected back. */
export default function WaitlistForm({ result }: { result?: string }) {
  const [email, setEmail] = useState("");
  const [picked, setPicked] = useState({ beta: true, v1: false });
  const [state, setState] = useState<"idle" | "sending" | "done">(result === "joined" ? "done" : "idle");
  const [error, setError] = useState((result && NO_JS_ERRORS[result]) || "");
  // Which field the error is about; null for server and network errors.
  const [badField, setBadField] = useState<Field>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const releaseRef = useRef<HTMLInputElement>(null);
  const refocusEmail = useRef(false);
  const hpRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);

  // The form is replaced by the confirmation, so move focus along with it.
  useEffect(() => {
    if (state === "done") doneRef.current?.focus();
    if (state === "idle" && refocusEmail.current) {
      refocusEmail.current = false;
      emailRef.current?.focus();
    }
  }, [state]);

  function clearError() {
    setError("");
    setBadField(null);
  }

  function fail(field: Field, message: string) {
    setError(message);
    setBadField(field);
    if (field === "email") emailRef.current?.focus();
    if (field === "release") releaseRef.current?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === "sending") return;
    if (!picked.beta && !picked.v1) {
      fail("release", "Pick at least one release.");
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      fail("email", "Enter a valid email address.");
      return;
    }
    clearError();
    setState("sending");
    try {
      const res = await fetch("/api/v1/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), ...picked, hp: hpRef.current?.value ?? "" }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Something went wrong. Please try again.");
        setState("idle");
        return;
      }
      setState("done");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setState("idle");
    }
  }

  if (state === "done") {
    const address = email.trim();
    const which = picked.beta && picked.v1 ? "the beta and V1" : picked.beta ? "the beta" : "V1";
    return (
      <div className="rounded-2xl bg-white p-6 text-slate-900">
        <h2 id="waitlist-email" ref={doneRef} tabIndex={-1} className="text-xl font-bold outline-none">
          You&apos;re on the list
        </h2>
        {address ? (
          <>
            <p className="mt-2 leading-relaxed text-slate-600">
              We&apos;ll email <span className="break-all font-semibold text-slate-900">{address}</span> when{" "}
              {which} {picked.beta && picked.v1 ? "open" : "opens"}.
            </p>
            <button
              type="button"
              onClick={() => {
                refocusEmail.current = true;
                setState("idle");
              }}
              className="mt-2 py-2 text-sm font-semibold text-brand-700 underline underline-offset-4"
            >
              Wrong address? Change it
            </button>
          </>
        ) : (
          <p className="mt-2 leading-relaxed text-slate-600">We&apos;ll email you when it&apos;s ready.</p>
        )}
      </div>
    );
  }

  return (
    <form method="post" action="/api/v1/waitlist" onSubmit={submit} noValidate className="rounded-2xl bg-white p-4 text-slate-900 sm:p-5">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Which release do you want? Pick one or both.</legend>
        <div className="grid gap-2 min-[350px]:grid-cols-2">
          {RELEASES.map((r) => (
            <label
              key={r.id}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 has-[:focus-visible]:ring-offset-2 ${
                picked[r.id] ? "border-brand-600 bg-brand-50" : "border-slate-500 bg-white"
              }`}
            >
              <input
                ref={r.id === "beta" ? releaseRef : undefined}
                type="checkbox"
                aria-invalid={badField === "release" || undefined}
                aria-describedby={badField === "release" ? "waitlist-error" : undefined}
                name={r.id}
                checked={picked[r.id]}
                onChange={(e) => {
                  setPicked((p) => ({ ...p, [r.id]: e.target.checked }));
                  clearError();
                }}
                className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600"
              />
              <span>
                <span className="block font-semibold leading-6">{r.name}</span>
                <span className="block text-[13px] leading-snug text-slate-600">{r.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label htmlFor="waitlist-email" className="mt-4 block text-sm font-semibold">
        Email
      </label>
      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
        <input
          ref={emailRef}
          id="waitlist-email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) clearError();
          }}
          placeholder="you@example.com"
          aria-invalid={badField === "email" || undefined}
          aria-describedby={badField === "email" ? "waitlist-error" : undefined}
          className="h-12 w-full min-w-0 shrink-0 rounded-xl sm:w-auto sm:flex-1 sm:shrink scroll-mt-72 border border-slate-500 px-4 text-base outline-none placeholder:text-slate-500 focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
        <button
          type="submit"
          disabled={state === "sending"}
          className="h-12 shrink-0 rounded-xl bg-brand-600 px-6 font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60"
        >
          {state === "sending" ? "Joining…" : "Join waitlist"}
        </button>
      </div>

      {/* Honeypot: off-screen and skipped by keyboards and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <input ref={hpRef} type="text" name="hp_extra" tabIndex={-1} autoComplete="off" />
      </div>

      <p id="waitlist-error" role="alert" className={error ? "mt-2 text-sm font-medium text-red-700" : "sr-only"}>
        {error}
      </p>
      <p className="mt-3 text-[13px] text-slate-600">We&apos;ll only email you about Motiv releases.</p>
    </form>
  );
}
