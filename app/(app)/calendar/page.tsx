import Link from "next/link";
import { redirect } from "next/navigation";
import CalendarSettings from "@/components/CalendarSettings";
import { getCurrentUser } from "@/lib/auth";
import { getCalendarConnection } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const c = await getCalendarConnection(user.id);

  return (
    <main className="space-y-4 px-4 py-5">
      <div>
        <Link href="/settings" className="text-xs font-semibold text-brand-600">
          ‹ Settings
        </Link>
        <h1 className="mt-1 text-2xl font-extrabold">Calendar</h1>
        <p className="text-sm text-slate-500">
          Your coach plans around your real schedule and adds appointments you mention.
        </p>
      </div>
      {/* The stored credential never leaves the server. */}
      <CalendarSettings
        connection={
          c && {
            account: c.account,
            status: c.status,
            defaultCalendar: c.default_calendar,
            calendars: c.calendars.map(({ url, name, writable }) => ({ url, name, writable })),
          }
        }
      />
    </main>
  );
}
