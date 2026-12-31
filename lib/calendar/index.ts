import { createHash, randomUUID } from "crypto";
import {
  deleteCalendarConnection,
  getCalendarConnection,
  saveCalendarConnection,
  updateCalendarConnection,
  type CalendarConnection,
} from "../data";
import {
  CalendarAuthError,
  CalendarError,
  deleteObject,
  discover,
  listCalendars,
  putObject,
  queryRange,
  type Login,
} from "./caldav";
import { decryptSecret, encryptSecret } from "./crypto";
import { buildEvent, editEvent, occurrences, removeOccurrence, type EventFields, type EventPatch, type Occurrence } from "./ics";
import { addDays, localDate, zonedToUtc } from "./time";

type Who = { id: string; timezone: string };

export interface CalendarEvent extends Occurrence {
  ref: string;
  calendar: string;
  shared: boolean;
  writable: boolean;
  url: string;
  etag: string | null;
  data: string;
}

const CALENDARS_TTL_MS = 60 * 60 * 1000;
const context = (userId: string) => `${userId}:apple`;

function loginFor(c: CalendarConnection): Login {
  try {
    return { account: c.account, password: decryptSecret(c.secret_enc, context(c.user_id)) };
  } catch {
    throw new CalendarAuthError(); // the app's key changed: they need to reconnect
  }
}

/** Verify the sign-in with Apple, then store it encrypted. */
export async function connectApple(userId: string, account: string, password: string): Promise<void> {
  const login = { account, password };
  const { homeUrl, addresses, defaultCalendar } = await discover(login);
  const calendars = await listCalendars(login, homeUrl);
  const own = calendars.filter((c) => c.writable && !c.shared);
  if (calendars.length === 0) throw new CalendarError("No calendars found in that iCloud account");
  const preferred = own.find((c) => c.url === defaultCalendar) ?? own[0] ?? calendars.find((c) => c.writable);
  await saveCalendarConnection({
    user_id: userId,
    provider: "apple",
    account,
    secret_enc: encryptSecret(password, context(userId)),
    home_url: homeUrl,
    addresses: addresses.concat(account).filter((a, i, all) => all.indexOf(a) === i),
    calendars,
    calendars_synced_at: new Date().toISOString(),
    default_calendar: preferred?.url ?? null,
    status: "active",
  });
}

export const disconnectCalendar = deleteCalendarConnection;

export async function setDefaultCalendar(userId: string, url: string): Promise<boolean> {
  const c = await getCalendarConnection(userId);
  if (!c?.calendars.some((x) => x.url === url && x.writable)) return false;
  await updateCalendarConnection(userId, { default_calendar: url });
  return true;
}

/** Load the active connection and run something with it, noting a revoked password. */
async function withCalendar<T>(user: Who, fn: (c: CalendarConnection, login: Login) => Promise<T>): Promise<T> {
  const c = await getCalendarConnection(user.id);
  if (!c) throw new CalendarError("No calendar is connected");
  if (c.status !== "active") throw new CalendarError("The calendar connection expired. Reconnect it in Settings.");
  try {
    const login = loginFor(c);
    // Pick up calendars added or removed since we last looked.
    if (Date.now() - new Date(c.calendars_synced_at).getTime() > CALENDARS_TTL_MS) {
      c.calendars = await listCalendars(login, c.home_url);
      await updateCalendarConnection(user.id, {
        calendars: c.calendars,
        calendars_synced_at: new Date().toISOString(),
      });
    }
    return await fn(c, login);
  } catch (err) {
    if (err instanceof CalendarAuthError) {
      await updateCalendarConnection(user.id, { status: "expired" });
      throw new CalendarError("The calendar connection expired. Reconnect it in Settings.");
    }
    throw err;
  }
}

/** Short stable handle for one occurrence: its local date plus a hash, so it can be looked up again. */
function refFor(o: Occurrence, url: string, tz: string): string {
  const hash = createHash("sha256").update(`${url}#${o.recurrenceId ?? ""}`).digest("hex").slice(0, 10);
  return `${localDate(o.start, tz)}_${hash}`;
}

async function read(c: CalendarConnection, login: Login, from: Date, to: Date, tz: string): Promise<CalendarEvent[]> {
  const lists = await Promise.all(
    c.calendars.map(async (cal) => {
      let objects;
      try {
        objects = await queryRange(login, cal.url, from, to);
      } catch (err) {
        // A calendar deleted since the last sync shouldn't hide the rest.
        if (err instanceof CalendarError && err.status === 404) return [];
        throw err;
      }
      const out: CalendarEvent[] = [];
      objects.forEach((obj) => {
        try {
          occurrences(obj.data, from, to, tz, c.addresses).forEach((o) => {
            out.push({
              ...o,
              ref: refFor(o, obj.url, tz),
              calendar: cal.name,
              shared: cal.shared,
              writable: cal.writable,
              url: obj.url,
              etag: obj.etag,
              data: obj.data,
            });
          });
        } catch {
          console.error("[calendar] skipped an event that couldn't be parsed");
        }
      });
      return out;
    })
  );
  return lists
    .reduce<CalendarEvent[]>((a, b) => a.concat(b), [])
    .filter((e) => !e.declined)
    .sort((a, b) => a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title));
}

/** Events on local days `fromDate`..`toDate` inclusive. */
export function eventsBetween(user: Who, fromDate: string, toDate: string): Promise<CalendarEvent[]> {
  const tz = user.timezone;
  return withCalendar(user, (c, login) =>
    read(c, login, zonedToUtc(fromDate, "00:00", tz), zonedToUtc(addDays(toDate, 1), "00:00", tz), tz)
  );
}

async function findByRef(c: CalendarConnection, login: Login, ref: string, tz: string): Promise<CalendarEvent> {
  const date = ref.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}_[0-9a-f]{10}$/.test(ref)) throw new CalendarError("That isn't a valid event id");
  const day = await read(c, login, zonedToUtc(date, "00:00", tz), zonedToUtc(addDays(date, 1), "00:00", tz), tz);
  const found = day.find((e) => e.ref === ref);
  if (!found) throw new CalendarError("That event has moved or been deleted. Read the calendar again.");
  return found;
}

/** Changes to these would message other people, so they stay with the user. */
function assertEditable(e: CalendarEvent): void {
  if (!e.writable) throw new CalendarError(`"${e.calendar}" is a read-only calendar`);
  if (e.people.length > 0) {
    throw new CalendarError(
      "Other people are on this event, so changing it would notify them. Ask the user to do it in Apple Calendar."
    );
  }
}

export function addEvent(
  user: Who,
  f: EventFields,
  calendarName?: string
): Promise<{ calendar: string; alreadyThere: boolean }> {
  const tz = user.timezone;
  return withCalendar(user, async (c, login) => {
    const writable = c.calendars.filter((x) => x.writable);
    const target = calendarName
      ? writable.find((x) => x.name.toLowerCase() === calendarName.trim().toLowerCase())
      : writable.find((x) => x.url === c.default_calendar) ?? writable[0];
    if (!target) {
      throw new CalendarError(`No calendar to write to. Choose from: ${writable.map((x) => x.name).join(", ") || "none"}`);
    }
    // Don't add the same thing twice, whether the user or an earlier turn put it there.
    const start = zonedToUtc(f.date, f.startTime ?? "00:00", tz);
    const day = await read(c, login, zonedToUtc(f.date, "00:00", tz), zonedToUtc(addDays(f.date, 1), "00:00", tz), tz);
    const same = day.find(
      (e) =>
        e.title.trim().toLowerCase() === f.title.trim().toLowerCase() &&
        e.allDay === !f.startTime &&
        e.start.getTime() === start.getTime()
    );
    if (same) return { calendar: same.calendar, alreadyThere: true };

    const uid = randomUUID().toUpperCase();
    const base = target.url.endsWith("/") ? target.url : `${target.url}/`;
    await putObject(login, `${base}${uid}.ics`, buildEvent(uid, f, tz), null);
    return { calendar: target.name, alreadyThere: false };
  });
}

export function changeEvent(user: Who, ref: string, patch: EventPatch, series: boolean): Promise<{ title: string }> {
  return withCalendar(user, async (c, login) => {
    const e = await findByRef(c, login, ref, user.timezone);
    assertEditable(e);
    await putObject(login, e.url, editEvent(e.data, e.recurrenceId, series, patch, user.timezone), e.etag);
    return { title: patch.title ?? e.title };
  });
}

export function removeEvent(user: Who, ref: string, series: boolean): Promise<{ title: string }> {
  return withCalendar(user, async (c, login) => {
    const e = await findByRef(c, login, ref, user.timezone);
    assertEditable(e);
    const rest = e.recurrenceId && !series ? removeOccurrence(e.data, e.recurrenceId) : null;
    if (rest) await putObject(login, e.url, rest, e.etag);
    else await deleteObject(login, e.url, e.etag);
    return { title: e.title };
  });
}

/** When the user is in one of their own timed, "busy" events right now: when the last one ends. */
export async function busyUntil(user: Who, now = new Date()): Promise<Date | null> {
  const events = await withCalendar(user, (c, login) =>
    read(c, login, now, new Date(now.getTime() + 60_000), user.timezone)
  );
  const ends = events
    .filter((e) => !e.allDay && e.busy && !e.shared && e.start <= now && e.end > now)
    .map((e) => e.end.getTime());
  return ends.length ? new Date(Math.max(...ends)) : null;
}

// Event text can come from other people (invites), so keep it on one line and
// free of anything that looks like our own id markers.
const clean = (s: string, max: number): string => {
  const t = s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function formatEvents(events: CalendarEvent[], tz: string, opts: { notes?: boolean } = {}): string {
  const time = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const dayName = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric", year: "numeric" });
  let last = "";
  const lines: string[] = [];
  events.forEach((e) => {
    const day = localDate(e.start, tz);
    if (day !== last) lines.push(`${dayName(day)} (${day})`);
    last = day;
    const lastDay = localDate(new Date(e.end.getTime() - 1), tz);
    const spans = e.end > e.start && lastDay !== day;
    const when = e.allDay
      ? `all day${spans ? ` through ${lastDay}` : ""}`
      : `${time(e.start)}–${time(e.end)}${spans ? ` (${localDate(e.end, tz)})` : ""}`;
    lines.push(
      `- ${when}: ${clean(e.title, 120)} [${clean(e.calendar, 40)}]` +
        (e.location ? ` @ ${clean(e.location, 100)}` : "") +
        (e.people.length ? ` with ${clean(e.people.slice(0, 6).join(", "), 160)}` : "") +
        (e.recurrenceId ? " (repeats)" : "") +
        (e.busy ? "" : " (marked free)") +
        (opts.notes && e.notes ? ` — notes: ${clean(e.notes, 300)}` : "") +
        ` <cal_event:${e.ref}>`
    );
  });
  return lines.join("\n");
}

/**
 * The next three days for the coach's context. Null when no calendar is
 * connected. Never throws: a calendar problem must not break the chat, but the
 * coach has to know it's blind rather than assume the day is free.
 */
export async function calendarContext(user: Who): Promise<string | null> {
  let connected = false;
  try {
    const c = await getCalendarConnection(user.id);
    if (!c) return null;
    connected = true;
    if (c.status !== "active") {
      return "(DISCONNECTED: Apple stopped accepting the saved password. Tell the user to reconnect in Settings → Calendar. You can't see or change their calendar.)";
    }
    const today = localDate(new Date(), user.timezone);
    const end = addDays(today, 2);
    const events = await Promise.race([
      eventsBetween(user, today, end),
      new Promise<never>((_, reject) => setTimeout(() => reject(new CalendarError("timed out")), 6000)),
    ]);
    const shown = events.slice(0, 40);
    return (
      (shown.length ? formatEvents(shown, user.timezone) : `(nothing scheduled from ${today} through ${end})`) +
      (events.length > shown.length ? `\n(${events.length - shown.length} more; use read_calendar)` : "")
    );
  } catch (err) {
    console.error("[calendar] context failed:", err instanceof CalendarError ? err.message : "unexpected error");
    return connected
      ? "(COULDN'T LOAD just now. Don't assume the day is free; try read_calendar if it matters, and say so if that fails.)"
      : null;
  }
}
