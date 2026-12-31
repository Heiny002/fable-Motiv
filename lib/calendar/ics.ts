import ICAL from "ical.js";
import { addDays, localDate, localTime, zonedToUtc } from "./time";
import { buildVtimezone } from "./vtimezone";

export interface Occurrence {
  /** Identifies one occurrence of a repeating event; null for a one-off. */
  recurrenceId: string | null;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string;
  notes: string;
  /** Other people on the event (never the user). */
  people: string[];
  declined: boolean;
  /** False when the event is marked "free". */
  busy: boolean;
}

export interface EventFields {
  title: string;
  /** Local start date, and end date (inclusive) for all-day events. */
  date: string;
  endDate?: string;
  /** Local "HH:MM"; omit both for all-day. An end at or before the start means the next day. */
  startTime?: string;
  endTime?: string;
  location?: string;
  notes?: string;
  repeat?: "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
  repeatUntil?: string;
}

export type EventPatch = Partial<Omit<EventFields, "repeat" | "repeatUntil" | "endDate">>;

const MAX_ITERATIONS = 20_000;
const pad = (n: number): string => String(n).padStart(2, "0");

/** ICAL time -> real instant. Dates and "floating" times mean the user's own timezone. */
function toDate(t: ICAL.Time, tz: string): Date {
  if (t.isDate || t.zone === ICAL.Timezone.localTimezone) {
    return zonedToUtc(
      `${t.year}-${pad(t.month)}-${pad(t.day)}`,
      t.isDate ? "00:00" : `${pad(t.hour)}:${pad(t.minute)}`,
      tz
    );
  }
  return t.toJSDate();
}

function mailOf(p: ICAL.Property): string {
  return String(p.getFirstValue() ?? "").toLowerCase().replace(/^mailto:/, "");
}

function describe(e: ICAL.Event, start: ICAL.Time, end: ICAL.Time, rid: string | null, tz: string, me: string[]): Occurrence {
  const c = e.component;
  const attendees = c.getAllProperties("attendee");
  const mine = attendees.filter((a) => me.includes(mailOf(a)));
  const organizer = c.getFirstProperty("organizer");
  const others = attendees.concat(organizer ? [organizer] : []).filter((a) => !me.includes(mailOf(a)));
  const names = others.map((a) => String(a.getParameter("cn") || mailOf(a)));
  return {
    recurrenceId: rid,
    title: e.summary || "(no title)",
    start: toDate(start, tz),
    end: toDate(end, tz),
    allDay: start.isDate,
    location: e.location || "",
    notes: e.description || "",
    people: names.filter((n, i) => n && names.indexOf(n) === i),
    declined: mine.some((a) => String(a.getParameter("partstat") ?? "").toUpperCase() === "DECLINED"),
    busy: String(c.getFirstPropertyValue("transp") ?? "").toUpperCase() !== "TRANSPARENT",
  };
}

const isCancelled = (e: ICAL.Event): boolean =>
  String(e.component.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";

function load(data: string): { cal: ICAL.Component; master: ICAL.Event | null; exceptions: ICAL.Event[] } {
  const cal = new ICAL.Component(ICAL.parse(data));
  const all = cal.getAllSubcomponents("vevent");
  const m = all.find((v) => !v.hasProperty("recurrence-id"));
  return {
    cal,
    master: m ? new ICAL.Event(m) : null,
    exceptions: all.filter((v) => v.hasProperty("recurrence-id")).map((v) => new ICAL.Event(v)),
  };
}

/** All occurrences in one event object that overlap [from, to). */
export function occurrences(data: string, from: Date, to: Date, tz: string, me: string[]): Occurrence[] {
  const { master, exceptions } = load(data);
  const out: Occurrence[] = [];
  const overlaps = (o: Occurrence) =>
    o.start < to && (o.end > from || (o.end.getTime() === o.start.getTime() && o.start >= from));
  const add = (e: ICAL.Event, s: ICAL.Time, en: ICAL.Time, rid: string | null) => {
    if (isCancelled(e)) return;
    const o = describe(e, s, en, rid, tz, me);
    if (overlaps(o)) out.push(o);
  };

  const replaced = exceptions.map((x) => toDate(x.recurrenceId, tz).getTime());
  exceptions.forEach((x) => add(x, x.startDate, x.endDate, x.recurrenceId.toString()));

  if (master && !master.isRecurring()) add(master, master.startDate, master.endDate, null);
  if (master && master.isRecurring()) {
    const it = master.iterator();
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const next = it.next();
      if (!next) break;
      const at = toDate(next, tz);
      if (at >= to) break;
      if (replaced.includes(at.getTime())) continue;
      const end = next.clone();
      end.addDuration(master.duration);
      add(master, next, end, next.toString());
    }
  }
  return out;
}

/** A local wall-clock time in the user's timezone, with its VTIMEZONE added to the calendar. */
function localIcalTime(cal: ICAL.Component, date: string, time: string, tz: string): ICAL.Time {
  let zone = cal.getTimeZoneByID(tz);
  if (!zone) {
    const comp = new ICAL.Component(ICAL.parse(buildVtimezone(tz, Number(date.slice(0, 4)))));
    cal.addSubcomponent(comp);
    zone = new ICAL.Timezone(comp);
  }
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new ICAL.Time({ year: y, month: mo, day: d, hour: h, minute: mi, second: 0, isDate: false }, zone);
}

const icalDate = (date: string): ICAL.Time => ICAL.Time.fromDateString(date);

function setWhen(cal: ICAL.Component, e: ICAL.Event, f: { date: string; endDate?: string; startTime?: string; endTime?: string }, tz: string): void {
  e.component.removeAllProperties("duration");
  if (!f.startTime) {
    e.startDate = icalDate(f.date);
    e.endDate = icalDate(addDays(f.endDate ?? f.date, 1)); // DTEND is exclusive
    return;
  }
  const endTime = f.endTime ?? f.startTime;
  e.startDate = localIcalTime(cal, f.date, f.startTime, tz);
  e.endDate = localIcalTime(cal, endTime <= f.startTime ? addDays(f.date, 1) : f.date, endTime, tz);
}

function touch(e: ICAL.Event): void {
  const now = ICAL.Time.now().convertToZone(ICAL.Timezone.utcTimezone);
  e.component.updatePropertyWithValue("dtstamp", now);
  e.component.updatePropertyWithValue("last-modified", now);
}

const RULES = {
  daily: { freq: "DAILY" },
  weekdays: { freq: "WEEKLY", byday: ["MO", "TU", "WE", "TH", "FR"] },
  weekly: { freq: "WEEKLY" },
  monthly: { freq: "MONTHLY" },
  yearly: { freq: "YEARLY" },
} as const;

export function buildEvent(uid: string, f: EventFields, tz: string): string {
  const cal = new ICAL.Component("vcalendar");
  cal.addPropertyWithValue("version", "2.0");
  cal.addPropertyWithValue("prodid", "-//Motiv//Coach//EN");
  const v = new ICAL.Component("vevent");
  const e = new ICAL.Event(v);
  e.uid = uid;
  e.summary = f.title;
  if (f.location) e.location = f.location;
  if (f.notes) e.description = f.notes;
  setWhen(cal, e, f, tz);
  if (f.repeat) {
    const until = f.repeatUntil
      ? f.startTime
        ? ICAL.Time.fromJSDate(new Date(zonedToUtc(addDays(f.repeatUntil, 1), "00:00", tz).getTime() - 1000), true)
        : icalDate(f.repeatUntil)
      : undefined;
    v.addPropertyWithValue("rrule", ICAL.Recur.fromData({ ...RULES[f.repeat], ...(until ? { until } : {}) } as never));
  }
  touch(e);
  cal.addSubcomponent(v);
  return cal.toString();
}

/** The library's Time for one occurrence of a repeating event, matched by id. */
function findOccurrence(master: ICAL.Event, rid: string): ICAL.Time {
  const it = master.iterator();
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const next = it.next();
    if (!next) break;
    if (next.toString() === rid) return next;
  }
  throw new Error("Couldn't find that occurrence");
}

function applyPatch(cal: ICAL.Component, e: ICAL.Event, patch: EventPatch, tz: string): void {
  if (patch.title !== undefined) e.summary = patch.title;
  if (patch.location !== undefined) e.location = patch.location;
  if (patch.notes !== undefined) e.description = patch.notes;
  if (patch.date !== undefined || patch.startTime !== undefined || patch.endTime !== undefined) {
    const start = toDate(e.startDate, tz);
    const end = toDate(e.endDate, tz);
    const allDay = e.startDate.isDate;
    const date = patch.date ?? localDate(start, tz);
    if (allDay && !patch.startTime) {
      const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000));
      setWhen(cal, e, { date, endDate: addDays(date, days - 1) }, tz);
    } else {
      const startTime = patch.startTime ?? localTime(start, tz);
      e.component.removeAllProperties("duration");
      if (patch.endTime) {
        setWhen(cal, e, { date, startTime, endTime: patch.endTime }, tz);
      } else {
        // Keep the event's length when only its start moves.
        const length = allDay ? 3_600_000 : end.getTime() - start.getTime();
        const newEnd = new Date(zonedToUtc(date, startTime, tz).getTime() + length);
        e.startDate = localIcalTime(cal, date, startTime, tz);
        e.endDate = localIcalTime(cal, localDate(newEnd, tz), localTime(newEnd, tz), tz);
      }
    }
  }
  const seq = Number(e.component.getFirstPropertyValue("sequence") ?? 0) || 0;
  e.component.updatePropertyWithValue("sequence", seq + 1);
  touch(e);
}

/**
 * Edit an event. For a repeating one this changes just the given occurrence,
 * unless `series`, which only supports text changes (moving a whole series
 * would silently break its repeat rule and past exceptions).
 */
export function editEvent(data: string, rid: string | null, series: boolean, patch: EventPatch, tz: string): string {
  const { cal, master, exceptions } = load(data);
  if (rid && !series) {
    const existing = exceptions.find((x) => x.recurrenceId.toString() === rid);
    if (existing) {
      applyPatch(cal, existing, patch, tz);
      return cal.toString();
    }
    if (!master) throw new Error("Couldn't find that occurrence");
    const at = findOccurrence(master, rid);
    const end = at.clone();
    end.addDuration(master.duration);
    const copy = new ICAL.Component(JSON.parse(JSON.stringify(master.component.jCal)));
    ["rrule", "rdate", "exdate", "exrule", "duration"].forEach((p) => copy.removeAllProperties(p));
    cal.addSubcomponent(copy);
    const e = new ICAL.Event(copy);
    e.startDate = at.clone();
    e.endDate = end;
    e.recurrenceId = at.clone();
    applyPatch(cal, e, patch, tz);
    return cal.toString();
  }
  if (!master) throw new Error("Couldn't find that event");
  if (series && (patch.date || patch.startTime || patch.endTime)) {
    throw new Error("Moving a whole repeating series isn't supported. Move single occurrences, or have the user do it in Apple Calendar.");
  }
  applyPatch(cal, master, patch, tz);
  return cal.toString();
}

/** Remove one occurrence of a repeating event. Returns null when nothing would be left. */
export function removeOccurrence(data: string, rid: string): string | null {
  const { cal, master, exceptions } = load(data);
  const x = exceptions.find((e) => e.recurrenceId.toString() === rid);
  const at = x ? x.recurrenceId : master ? findOccurrence(master, rid) : null;
  if (x) cal.removeSubcomponent(x.component);
  if (!master) return exceptions.length > 1 ? cal.toString() : null;
  if (at) {
    const prop = new ICAL.Property("exdate");
    if (at.isDate) prop.resetType("date");
    prop.setValue(at);
    const tzid = master.component.getFirstProperty("dtstart")?.getParameter("tzid");
    if (tzid) prop.setParameter("tzid", String(tzid));
    master.component.addProperty(prop);
  }
  touch(master);
  return cal.toString();
}
