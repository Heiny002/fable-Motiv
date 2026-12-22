import Link from "next/link";
import { redirect } from "next/navigation";
import CopyEmails from "@/components/CopyEmails";
import { isAdmin } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { listWaitlist } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function AdminWaitlistPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!isAdmin(user.email)) redirect("/settings");

  const rows = await listWaitlist();
  const beta = rows.filter((r) => r.wants_beta).map((r) => r.email);
  const v1 = rows.filter((r) => r.wants_v1).map((r) => r.email);

  return (
    <main className="space-y-4 px-4 py-5">
      <div>
        <Link href="/settings" className="text-xs font-semibold text-brand-600">
          ‹ Settings
        </Link>
        <h1 className="mt-1 text-2xl font-extrabold">Waitlist</h1>
        <p className="text-sm text-slate-500">
          {rows.length} {rows.length === 1 ? "person" : "people"} · {beta.length} for beta · {v1.length} for V1
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <CopyEmails label="Copy beta emails" emails={beta} />
        <CopyEmails label="Copy V1 emails" emails={v1} />
      </div>

      {rows.length === 0 && (
        <p className="rounded-2xl bg-white p-4 text-sm text-slate-500 shadow-sm">
          Nobody yet. Signups from the landing page show up here.
        </p>
      )}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-2xl bg-white p-3.5 shadow-sm">
            <p className="break-all text-[15px] font-medium">{r.email}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {[r.wants_beta && "Beta", r.wants_v1 && "V1"].filter(Boolean).join(" + ")} · joined{" "}
              {new Date(r.created_at).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
                timeZone: user.timezone,
              })}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
