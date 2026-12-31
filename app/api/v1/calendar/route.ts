import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withUser } from "@/lib/api";
import { connectApple, disconnectCalendar, setDefaultCalendar } from "@/lib/calendar";
import { CalendarAuthError, CalendarError } from "@/lib/calendar/caldav";
import { normalizeAppPassword } from "@/lib/calendar/appPassword";

export const runtime = "nodejs";
export const maxDuration = 60;

const connectSchema = z.object({
  account: z.string().trim().toLowerCase().email("Enter the email you use for your Apple Account"),
  password: z.string().max(200),
});

export const POST = withUser(async (user, req) => {
  const { account, password } = await parseBody(req, connectSchema);
  const appPassword = normalizeAppPassword(password);
  // Refuse anything that isn't an app-specific password, so a real Apple password is never used or stored.
  if (!appPassword) {
    return NextResponse.json(
      { error: "That doesn't look like an app-specific password. They look like abcd-efgh-ijkl-mnop." },
      { status: 400 }
    );
  }
  try {
    await connectApple(user.id, account, appPassword);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CalendarAuthError) {
      return NextResponse.json(
        { error: "Apple didn't accept that. Check the email and create a fresh app-specific password." },
        { status: 400 }
      );
    }
    if (err instanceof CalendarError) return NextResponse.json({ error: `${err.message}.` }, { status: 502 });
    throw err;
  }
});

export const PATCH = withUser(async (user, req) => {
  const { default_calendar } = await parseBody(req, z.object({ default_calendar: z.string().max(1000) }));
  if (!(await setDefaultCalendar(user.id, default_calendar))) {
    return NextResponse.json({ error: "That calendar isn't available" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
});

export const DELETE = withUser(async (user) => {
  await disconnectCalendar(user.id);
  return NextResponse.json({ ok: true });
});
