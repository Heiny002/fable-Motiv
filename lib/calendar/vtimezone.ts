import { offsetAt } from "./time";

// Builds the VTIMEZONE block calendar files need, from the runtime's own
// timezone data. Repeating events depend on it to stay put across DST.

const HOUR = 3_600_000;
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const pad = (n: number): string => String(n).padStart(2, "0");

interface Change {
  /** Local wall clock (as a UTC date) just before the clocks change. */
  wall: Date;
  from: number;
  to: number;
}

function changesIn(year: number, tz: string): Change[] {
  const out: Change[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  for (let t = Date.UTC(year, 0, 1); t < end; t += 24 * HOUR) {
    const from = offsetAt(t, tz);
    const to = offsetAt(t + 24 * HOUR, tz);
    if (from === to) continue;
    let lo = t;
    let hi = t + 24 * HOUR;
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
      if (offsetAt(mid, tz) === from) lo = mid;
      else hi = mid;
    }
    out.push({ wall: new Date(hi + from), from, to });
  }
  return out;
}

function offset(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  return `${ms < 0 ? "-" : "+"}${pad(Math.floor(m / 60))}${pad(m % 60)}`;
}

const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace(/[-:]/g, "");

function block(kind: string, from: number, to: number, start: string, rule?: string): string[] {
  return [
    `BEGIN:${kind}`,
    `TZOFFSETFROM:${offset(from)}`,
    `TZOFFSETTO:${offset(to)}`,
    `DTSTART:${start}`,
    ...(rule ? [`RRULE:${rule}`] : []),
    `END:${kind}`,
  ];
}

/** "Second Sunday of March" style rule that fits every sampled year, or null. */
function yearlyRule(samples: Date[]): string | null {
  const [a] = samples;
  const same = (f: (d: Date) => number) => samples.every((d) => f(d) === f(a));
  if (!same((d) => d.getUTCMonth()) || !same((d) => d.getUTCDay()) || !same((d) => d.getUTCHours() * 60 + d.getUTCMinutes())) {
    return null;
  }
  const nth = (d: Date) => Math.ceil(d.getUTCDate() / 7);
  const isLast = (d: Date) =>
    d.getUTCDate() + 7 > new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const n = samples.every(isLast) ? -1 : same(nth) ? nth(a) : null;
  return n === null ? null : `FREQ=YEARLY;BYMONTH=${a.getUTCMonth() + 1};BYDAY=${n}${DAYS[a.getUTCDay()]}`;
}

export function buildVtimezone(tz: string, year: number): string {
  const years = Array.from({ length: 8 }, (_, i) => year - 1 + i).map((y) => changesIn(y, tz));
  const lines = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  const flat = years.reduce<Change[]>((a, b) => a.concat(b), []);

  if (flat.length === 0) {
    const o = offsetAt(Date.UTC(year, 0, 1), tz);
    lines.push(...block("STANDARD", o, o, "19700101T000000"));
  } else {
    const kind = (c: Change) => (c.to > c.from ? "DAYLIGHT" : "STANDARD");
    const regular = years.every((y) => y.length === 2);
    const rules = regular ? [0, 1].map((i) => yearlyRule(years.map((y) => y[i].wall))) : [];
    if (regular && rules.every(Boolean)) {
      rules.forEach((rule, i) => {
        const c = years[0][i];
        lines.push(...block(kind(c), c.from, c.to, stamp(c.wall), rule as string));
      });
    } else {
      // Irregular zones: list each change.
      const first = flat[0];
      lines.push(...block("STANDARD", first.from, first.from, "19700101T000000"));
      flat.forEach((c) => lines.push(...block(kind(c), c.from, c.to, stamp(c.wall))));
    }
  }
  return lines.concat("END:VTIMEZONE").join("\r\n");
}
