import { isAdmin } from "./admin";
import { countUsageSince, earliestUsageSince, recordUsage, type KindFilter } from "./data";
import type { PublicUser } from "./types";

/**
 * Two separate rolling-24h budgets, so listening to replies or dictating a
 * message never eats into how much someone can actually talk to their coach:
 *  - "ai":    chat, check-in replies, social posts   (DAILY_MESSAGE_CAP, default 40)
 *  - "voice": speech-to-text and text-to-speech      (DAILY_VOICE_CAP, default 60)
 */
export const DAILY_CAP = Math.max(1, parseInt(process.env.DAILY_MESSAGE_CAP ?? "", 10) || 40);
export const DAILY_VOICE_CAP = Math.max(1, parseInt(process.env.DAILY_VOICE_CAP ?? "", 10) || 60);
const VOICE_KINDS = ["stt", "tts"];
const WINDOW_MS = 24 * 60 * 60 * 1000;

type Pool = "ai" | "voice";

function poolFor(kind: string): { pool: Pool; cap: number; filter: KindFilter } {
  return VOICE_KINDS.includes(kind)
    ? { pool: "voice", cap: DAILY_VOICE_CAP, filter: { only: VOICE_KINDS } }
    : { pool: "ai", cap: DAILY_CAP, filter: { except: VOICE_KINDS } };
}

export interface UsageResult {
  ok: boolean;
  pool: Pool;
  used: number;
  cap: number;
  /** When the oldest counted request ages out and a slot frees up. */
  resetsAt?: string;
}

/**
 * Check the user's rolling 24h usage for this kind's pool and, if under the
 * cap, record this request. Admins are exempt. Recording happens before the
 * model runs so a failed or abandoned call still counts — otherwise retries
 * could be used to dodge the cap.
 */
export async function takeUsage(user: PublicUser, kind: string): Promise<UsageResult> {
  const { pool, cap, filter } = poolFor(kind);
  if (isAdmin(user.email)) return { ok: true, pool, used: 0, cap };
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const used = await countUsageSince(user.id, since, filter);
  if (used >= cap) {
    const oldest = await earliestUsageSince(user.id, since, filter);
    return {
      ok: false,
      pool,
      used,
      cap,
      resetsAt: oldest ? new Date(new Date(oldest).getTime() + WINDOW_MS).toISOString() : undefined,
    };
  }
  await recordUsage(user.id, kind);
  return { ok: true, pool, used: used + 1, cap };
}

export function capMessage(r: UsageResult): string {
  const when = r.resetsAt
    ? new Date(r.resetsAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : "later today";
  if (r.pool === "voice") {
    return `You've used today's ${r.cap} voice requests. Voice comes back around ${when} — typing still works.`;
  }
  return `You've hit today's limit of ${r.cap} messages with your coach. A slot frees up around ${when} — your goals, plan, and Power List all still work in the meantime.`;
}
