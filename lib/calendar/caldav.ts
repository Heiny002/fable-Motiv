import { XMLParser } from "fast-xml-parser";

// Minimal CalDAV client for iCloud. The password is only ever sent to Apple.
const APPLE = "https://caldav.icloud.com/";
const TIMEOUT_MS = 8000;

/** Local development can point at a test server; production always uses Apple. */
function testServer(): string | null {
  return process.env.NODE_ENV !== "production" ? process.env.CALDAV_TEST_URL ?? null : null;
}

export class CalendarAuthError extends Error {
  constructor() {
    super("Apple didn't accept the sign-in");
  }
}
export class CalendarError extends Error {
  constructor(
    message: string,
    public status = 0
  ) {
    super(message);
  }
}

export interface Login {
  account: string;
  password: string;
}

export interface RemoteCalendar {
  url: string;
  name: string;
  writable: boolean;
  /** Someone else's calendar, shared with this user. */
  shared: boolean;
}

export interface CalendarObject {
  url: string;
  etag: string | null;
  data: string;
}

function assertAllowed(url: string): void {
  const u = new URL(url);
  const test = testServer();
  if (test && u.origin === new URL(test).origin) return;
  if (u.protocol === "https:" && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname)) return;
  throw new CalendarError("Refusing to contact an unexpected calendar server");
}

async function dav(
  login: Login,
  method: string,
  url: string,
  opts: { body?: string; headers?: Record<string, string> } = {}
): Promise<Response> {
  let target = url;
  for (let hop = 0; hop < 4; hop++) {
    assertAllowed(target);
    let res: Response;
    try {
      res = await fetch(target, {
        method,
        body: opts.body,
        headers: {
          Authorization: `Basic ${Buffer.from(`${login.account}:${login.password}`).toString("base64")}`,
          "User-Agent": "Motiv/1.0",
          ...(opts.body ? { "Content-Type": "application/xml; charset=utf-8" } : {}),
          ...opts.headers,
        },
        redirect: "manual", // we re-check the host before following
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CalendarError("Couldn't reach iCloud");
    }
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      target = new URL(loc, target).toString();
      continue;
    }
    if (res.status === 401) throw new CalendarAuthError();
    return res;
  }
  throw new CalendarError("Too many redirects from iCloud");
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  isArray: (name) => ["response", "propstat", "comp", "privilege", "href"].includes(name),
});

/* eslint-disable @typescript-eslint/no-explicit-any */
type Props = Record<string, any>;

async function multistatus(res: Response): Promise<Array<{ href: string; props: Props }>> {
  if (res.status !== 207) throw new CalendarError(`iCloud answered ${res.status}`, res.status);
  const doc = parser.parse(await res.text());
  const responses: any[] = doc?.multistatus?.response ?? [];
  return responses.map((r) => {
    const props: Props = {};
    for (const ps of r.propstat ?? []) {
      if (String(ps.status ?? "").includes(" 200")) Object.assign(props, ps.prop);
    }
    return { href: String(r.href?.[0] ?? ""), props };
  });
}

const text = (v: any): string => (v == null ? "" : typeof v === "object" ? String(v["#text"] ?? "") : String(v));
const has = (o: any, k: string): boolean => !!o && typeof o === "object" && k in o;

function propfind(login: Login, url: string, depth: "0" | "1", props: string): Promise<Response> {
  return dav(login, "PROPFIND", url, {
    headers: { Depth: depth },
    body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`,
  });
}

/** Sign in and find where this account's calendars live. */
export async function discover(
  login: Login
): Promise<{ homeUrl: string; addresses: string[]; defaultCalendar: string | null }> {
  const root = testServer() ?? APPLE;
  const [r] = await multistatus(await propfind(login, root, "0", "<d:current-user-principal/>"));
  const principal = r?.props["current-user-principal"]?.href?.[0];
  if (!principal) throw new CalendarError("iCloud didn't return an account");
  const principalUrl = new URL(text(principal), root).toString();

  const [p] = await multistatus(
    await propfind(
      login,
      principalUrl,
      "0",
      "<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-inbox-URL/>"
    )
  );
  const home = p?.props["calendar-home-set"]?.href?.[0];
  if (!home) throw new CalendarError("This Apple account has no iCloud calendars");
  const homeUrl = new URL(text(home), principalUrl).toString();
  assertAllowed(homeUrl);

  const addresses = ((p.props["calendar-user-address-set"]?.href ?? []) as any[])
    .map((h) => text(h).toLowerCase())
    .filter((h) => h.startsWith("mailto:"))
    .map((h) => h.slice(7));

  // The calendar new events go to by default, when the server says. Best effort.
  let defaultCalendar: string | null = null;
  const inbox = p.props["schedule-inbox-URL"]?.href?.[0];
  if (inbox) {
    try {
      const inboxUrl = new URL(text(inbox), homeUrl).toString();
      const [i] = await multistatus(await propfind(login, inboxUrl, "0", "<c:schedule-default-calendar-URL/>"));
      const d = i?.props["schedule-default-calendar-URL"]?.href?.[0];
      if (d) defaultCalendar = new URL(text(d), inboxUrl).toString();
    } catch {
      /* fall back to the first calendar */
    }
  }
  return { homeUrl, addresses, defaultCalendar };
}

export async function listCalendars(login: Login, homeUrl: string): Promise<RemoteCalendar[]> {
  const rows = await multistatus(
    await propfind(
      login,
      homeUrl,
      "1",
      "<d:displayname/><d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/>"
    )
  );
  return rows
    .filter(({ props }) => {
      if (!has(props.resourcetype, "calendar")) return false;
      const comps: any[] | undefined = props["supported-calendar-component-set"]?.comp;
      return !comps || comps.some((c) => c["@name"] === "VEVENT"); // skip reminders lists
    })
    .map(({ href, props }) => {
      const privs: any[] | undefined = props["current-user-privilege-set"]?.privilege;
      return {
        url: new URL(href, homeUrl).toString(),
        name: text(props.displayname) || "Calendar",
        writable: !privs || privs.some((p) => ["all", "write", "write-content"].some((k) => has(p, k))),
        shared: has(props.resourcetype, "shared"),
      };
    });
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

/** Every event object that touches [from, to). Recurring ones come back whole. */
export async function queryRange(
  login: Login,
  calendarUrl: string,
  from: Date,
  to: Date
): Promise<CalendarObject[]> {
  const res = await dav(login, "REPORT", calendarUrl, {
    headers: { Depth: "1" },
    body: `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`,
  });
  return (await multistatus(res))
    .map(({ href, props }) => ({
      url: new URL(href, calendarUrl).toString(),
      etag: text(props.getetag) || null,
      data: text(props["calendar-data"]),
    }))
    .filter((o) => o.data);
}

/** Create (no etag) or replace (etag of the version we read) one event object. */
export async function putObject(login: Login, url: string, data: string, etag: string | null): Promise<void> {
  const res = await dav(login, "PUT", url, {
    body: data,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      ...(etag ? { "If-Match": etag } : { "If-None-Match": "*" }),
    },
  });
  if (!res.ok) throw writeError(res.status);
}

export async function deleteObject(login: Login, url: string, etag: string | null): Promise<void> {
  const res = await dav(login, "DELETE", url, { headers: etag ? { "If-Match": etag } : {} });
  if (!res.ok && res.status !== 404) throw writeError(res.status);
}

function writeError(status: number): CalendarError {
  if (status === 412) return new CalendarError("That event just changed on another device. Read it again first.", 412);
  if (status === 403) return new CalendarError("That calendar is read-only", 403);
  return new CalendarError(`iCloud refused the change (${status})`, status);
}
