import { NextResponse } from "next/server";
import { busyUntil } from "@/lib/calendar";
import { claimEvent, findUserById, getCalendarConnection, holdEvent, listDueEvents } from "@/lib/data";
import { fireEvent } from "@/lib/coach/events";
import { allowProactive } from "@/lib/proactive";
import type { ScheduledEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

// A check-in is never pushed back more than this in total, however long the meetings run.
const MAX_HOLD_MS = 3 * 60 * 60 * 1000;

/**
 * If the coach proposed this check-in and the user is in a meeting, move it to
 * just after the meeting. Any calendar trouble means it simply fires on time.
 */
async function heldForMeeting(event: ScheduledEvent): Promise<boolean> {
  if (!event.hold_if_busy) return false;
  try {
    const [user, connection] = await Promise.all([
      findUserById(event.user_id),
      getCalendarConnection(event.user_id),
    ]);
    if (!user || connection?.status !== "active") return false;
    const end = await busyUntil(user);
    if (!end) return false;
    const until = end.getTime() + 2 * 60 * 1000;
    if (until - new Date(event.held_from ?? event.fire_at).getTime() > MAX_HOLD_MS) return false;
    await holdEvent(event, new Date(until).toISOString());
    return true;
  } catch {
    return false;
  }
}

// Runs every minute via Supabase pg_cron. Fires any scheduled events (timers,
// reminders, nudges) whose time has arrived — the backstop that works even when
// the user's phone is locked and the in-app countdown is suspended.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const due = await listDueEvents(new Date().toISOString());
  let fired = 0;
  let held = 0;
  for (const event of due) {
    if (await heldForMeeting(event)) {
      held += 1;
      continue;
    }
    const claimed = await claimEvent(event.id);
    if (!claimed) continue; // client's fire-on-zero already handled it
    const user = await findUserById(claimed.user_id);
    if (!user) continue;
    try {
      // A user who's gone quiet doesn't get timer/reminder pings; the event stays
      // consumed (already claimed) rather than firing the moment they return.
      if (!(await allowProactive(user))) continue;
      await fireEvent(user, claimed, { sendPush: true });
      fired += 1;
    } catch (err) {
      console.error("tick fireEvent error:", err);
    }
  }
  return NextResponse.json({ due: due.length, fired, held });
}
