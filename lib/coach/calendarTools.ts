import type Anthropic from "@anthropic-ai/sdk";
import { addEvent, changeEvent, eventsBetween, formatEvents, removeEvent } from "../calendar";
import { CalendarError } from "../calendar/caldav";
import type { EventFields, EventPatch } from "../calendar/ics";
import { addDays, isDate, isTime } from "../calendar/time";

const DATE = { type: "string", description: "Local date, YYYY-MM-DD" };
const TIME = { type: "string", description: "Local time, HH:MM (24h)" };
const EVENT_ID = { type: "string", description: "The value inside <cal_event:...>" };
const SERIES = {
  type: "boolean",
  description: "For a repeating event: true applies to the whole series, false (default) to this one occurrence",
};

// Only offered to the model when the user has a calendar connected.
export const calendarTools: Anthropic.Tool[] = [
  {
    name: "read_calendar",
    description:
      "Read the user's calendar for any range of up to 31 days, including event notes. The next three days are already in your context; use this for anything further out, for the past, or for an event's notes.",
    input_schema: { type: "object", properties: { from: DATE, to: DATE }, required: ["from", "to"] },
  },
  {
    name: "add_calendar_event",
    description:
      "Add an event to the user's calendar. Omit start_time for an all-day event. It can't invite other people.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        date: DATE,
        end_date: { type: "string", description: "Last day of a multi-day all-day event, YYYY-MM-DD" },
        start_time: TIME,
        end_time: { ...TIME, description: "Local time, HH:MM (24h). Defaults to one hour after the start." },
        location: { type: "string" },
        notes: { type: "string" },
        calendar: { type: "string", description: "Calendar name, only if the user named one" },
        repeat: { type: "string", enum: ["daily", "weekdays", "weekly", "monthly", "yearly"] },
        repeat_until: { type: "string", description: "Last date it repeats, YYYY-MM-DD" },
      },
      required: ["title", "date"],
    },
  },
  {
    name: "update_calendar_event",
    description:
      "Change an event. Send only the fields that change; moving start_time alone keeps its length. Doesn't work on events with other people on them.",
    input_schema: {
      type: "object",
      properties: {
        event_id: EVENT_ID,
        title: { type: "string" },
        date: DATE,
        start_time: TIME,
        end_time: TIME,
        location: { type: "string" },
        notes: { type: "string" },
        whole_series: SERIES,
      },
      required: ["event_id"],
    },
  },
  {
    name: "delete_calendar_event",
    description:
      "Delete an event. Only after the user has clearly said, in this conversation, that this specific event should go. Doesn't work on events with other people on them.",
    input_schema: {
      type: "object",
      properties: { event_id: EVENT_ID, whole_series: SERIES },
      required: ["event_id"],
    },
  },
];

export const isCalendarTool = (name: string): boolean => calendarTools.some((t) => t.name === name);

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function check(input: Record<string, unknown>): void {
  ["date", "end_date", "from", "to", "repeat_until"].forEach((k) => {
    if (str(input[k]) && !isDate(input[k])) throw new CalendarError(`${k} must be a real date, YYYY-MM-DD`);
  });
  ["start_time", "end_time"].forEach((k) => {
    if (str(input[k]) && !isTime(input[k])) throw new CalendarError(`${k} must be HH:MM, 24-hour`);
  });
}

export async function executeCalendarTool(
  user: { id: string; timezone: string },
  name: string,
  input: Record<string, unknown>
): Promise<{ result: string; mutated: boolean }> {
  try {
    check(input);
    const series = input.whole_series === true;
    switch (name) {
      case "read_calendar": {
        const from = str(input.from) ?? "";
        const to = str(input.to) ?? from;
        if (!from || to < from) throw new CalendarError("'to' must be on or after 'from'");
        if (to > addDays(from, 31)) throw new CalendarError("Read at most 31 days at a time");
        const events = await eventsBetween(user, from, to);
        const shown = events.slice(0, 150);
        return {
          result:
            (shown.length ? formatEvents(shown, user.timezone, { notes: true }) : "Nothing scheduled in that range.") +
            (events.length > shown.length ? `\n(${events.length - shown.length} more not shown; read a shorter range)` : ""),
          mutated: false,
        };
      }
      case "add_calendar_event": {
        const start = str(input.start_time);
        const title = str(input.title);
        const date = str(input.date);
        if (!title || !date) throw new CalendarError("title and date are required");
        if (!start && str(input.end_time)) throw new CalendarError("end_time needs a start_time");
        const endDate = str(input.end_date);
        if (endDate && (start || endDate < date)) {
          throw new CalendarError("end_date is only for all-day events and can't be before date");
        }
        const [h, m] = (start ?? "00:00").split(":").map(Number);
        const hourLater = `${String((h + 1) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
        const fields: EventFields = {
          title,
          date,
          endDate,
          startTime: start,
          endTime: start ? str(input.end_time) ?? hourLater : undefined,
          location: str(input.location),
          notes: str(input.notes),
          repeat: str(input.repeat) as EventFields["repeat"],
          repeatUntil: str(input.repeat_until),
        };
        const r = await addEvent(user, fields, str(input.calendar));
        return {
          result: JSON.stringify(
            r.alreadyThere ? { ok: true, note: `Already on the "${r.calendar}" calendar; nothing added` } : { ok: true, added_to: r.calendar }
          ),
          mutated: false,
        };
      }
      case "update_calendar_event": {
        const patch: EventPatch = {};
        if (str(input.title)) patch.title = str(input.title);
        if (str(input.date)) patch.date = str(input.date);
        if (str(input.start_time)) patch.startTime = str(input.start_time);
        if (str(input.end_time)) patch.endTime = str(input.end_time);
        if (typeof input.location === "string") patch.location = input.location.trim();
        if (typeof input.notes === "string") patch.notes = input.notes.trim();
        if (Object.keys(patch).length === 0) throw new CalendarError("Nothing to change");
        const r = await changeEvent(user, String(input.event_id), patch, series);
        return { result: JSON.stringify({ ok: true, updated: r.title }), mutated: false };
      }
      case "delete_calendar_event": {
        const r = await removeEvent(user, String(input.event_id), series);
        return { result: JSON.stringify({ ok: true, deleted: r.title }), mutated: false };
      }
      default:
        return { result: JSON.stringify({ error: `Unknown tool: ${name}` }), mutated: false };
    }
  } catch (err) {
    // The model must hear that it failed, so it never claims a change that didn't happen.
    const message = err instanceof Error ? err.message : "The calendar change failed";
    return { result: JSON.stringify({ error: message }), mutated: false };
  }
}
