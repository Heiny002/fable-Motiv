import { db } from "./supabase";
import type {
  ChatMessage,
  CheckIn,
  EventKind,
  Goal,
  GoalWithPlan,
  Memory,
  PlanItem,
  PowerDay,
  PowerDayStatus,
  PowerTask,
  PublicUser,
  ScheduledEvent,
  User,
} from "./types";

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  if (res.data === null) throw new Error("Not found");
  return res.data;
}

// ---------- users ----------

export async function createUser(input: {
  email: string;
  password_hash: string;
  name: string;
  invite_code?: string | null;
}): Promise<PublicUser> {
  return unwrap(
    await db()
      .from("users")
      .insert(input)
      .select("id,email,name,coach_style,allow_profanity,checkin_hour,bedtime,wake_time,last_evening_ritual,last_morning_ritual,onboarded,timezone,created_at")
      .single<PublicUser>()
  );
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const res = await db().from("users").select("*").eq("email", email).maybeSingle<User>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function findUserById(id: string): Promise<PublicUser | null> {
  const res = await db()
    .from("users")
    .select("id,email,name,coach_style,allow_profanity,checkin_hour,bedtime,wake_time,last_evening_ritual,last_morning_ritual,onboarded,timezone,created_at")
    .eq("id", id)
    .maybeSingle<PublicUser>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function updateUser(
  id: string,
  patch: Partial<
    Pick<
      User,
      | "name"
      | "coach_style"
      | "allow_profanity"
      | "checkin_hour"
      | "bedtime"
      | "wake_time"
      | "last_evening_ritual"
      | "last_morning_ritual"
      | "onboarded"
      | "timezone"
    >
  >
): Promise<PublicUser> {
  return unwrap(
    await db()
      .from("users")
      .update(patch)
      .eq("id", id)
      .select("id,email,name,coach_style,allow_profanity,checkin_hour,bedtime,wake_time,last_evening_ritual,last_morning_ritual,onboarded,timezone,created_at")
      .single<PublicUser>()
  );
}

// ---------- goals & plans ----------

export async function createGoal(input: {
  user_id: string;
  title: string;
  description?: string;
  target_date?: string | null;
}): Promise<Goal> {
  const existing = await listGoals(input.user_id);
  return unwrap(
    await db()
      .from("goals")
      .insert({ ...input, is_focus: existing.filter((g) => g.status === "active").length === 0 })
      .select("*")
      .single<Goal>()
  );
}

export async function listGoals(userId: string): Promise<Goal[]> {
  return unwrap(
    await db()
      .from("goals")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .returns<Goal[]>()
  );
}

export async function listGoalsWithPlans(userId: string): Promise<GoalWithPlan[]> {
  return unwrap(
    await db()
      .from("goals")
      .select("*, plan_items(*)")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .order("position", { referencedTable: "plan_items", ascending: true })
      .returns<GoalWithPlan[]>()
  );
}

export async function getGoal(userId: string, goalId: string): Promise<GoalWithPlan | null> {
  const res = await db()
    .from("goals")
    .select("*, plan_items(*)")
    .eq("user_id", userId)
    .eq("id", goalId)
    .order("position", { referencedTable: "plan_items", ascending: true })
    .maybeSingle<GoalWithPlan>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function updateGoal(
  userId: string,
  goalId: string,
  patch: Partial<Pick<Goal, "title" | "description" | "status" | "target_date" | "master_plan_summary">>
): Promise<Goal> {
  return unwrap(
    await db().from("goals").update(patch).eq("id", goalId).eq("user_id", userId).select("*").single<Goal>()
  );
}

export async function setFocusGoal(userId: string, goalId: string): Promise<void> {
  const client = db();
  const clear = await client.from("goals").update({ is_focus: false }).eq("user_id", userId);
  if (clear.error) throw new Error(clear.error.message);
  const set = await client.from("goals").update({ is_focus: true }).eq("id", goalId).eq("user_id", userId);
  if (set.error) throw new Error(set.error.message);
}

export async function replacePlanItems(
  goalId: string,
  items: Array<{ kind: "milestone" | "task"; title: string; detail?: string; due_date?: string | null }>
): Promise<PlanItem[]> {
  const client = db();
  const del = await client.from("plan_items").delete().eq("goal_id", goalId);
  if (del.error) throw new Error(del.error.message);
  return unwrap(
    await client
      .from("plan_items")
      .insert(items.map((item, i) => ({ ...item, goal_id: goalId, position: i })))
      .select("*")
      .returns<PlanItem[]>()
  );
}

/** Append new items to a goal's plan without touching existing items or their completion. */
export async function addPlanItems(
  goalId: string,
  items: Array<{ kind: "milestone" | "task"; title: string; detail?: string; due_date?: string | null }>
): Promise<PlanItem[]> {
  const client = db();
  const existing = unwrap(
    await client
      .from("plan_items")
      .select("position")
      .eq("goal_id", goalId)
      .order("position", { ascending: false })
      .limit(1)
      .returns<Array<{ position: number }>>()
  );
  const start = existing.length ? existing[0].position + 1 : 0;
  return unwrap(
    await client
      .from("plan_items")
      .insert(
        items.map((item, i) => ({
          kind: item.kind,
          title: item.title,
          detail: item.detail ?? "",
          due_date: item.due_date ?? null,
          goal_id: goalId,
          position: start + i,
        }))
      )
      .select("*")
      .returns<PlanItem[]>()
  );
}

export async function updatePlanItem(
  userId: string,
  itemId: string,
  patch: Partial<Pick<PlanItem, "title" | "detail" | "completed" | "due_date">>
): Promise<PlanItem> {
  // Ownership check via the parent goal.
  const item = await db()
    .from("plan_items")
    .select("id, goals!inner(user_id)")
    .eq("id", itemId)
    .eq("goals.user_id", userId)
    .maybeSingle();
  if (item.error) throw new Error(item.error.message);
  if (!item.data) throw new Error("Not found");

  const full: Record<string, unknown> = { ...patch };
  if (patch.completed !== undefined) {
    full.completed_at = patch.completed ? new Date().toISOString() : null;
  }
  return unwrap(
    await db().from("plan_items").update(full).eq("id", itemId).select("*").single<PlanItem>()
  );
}

// ---------- chat messages ----------

export async function addMessage(input: {
  user_id: string;
  role: "user" | "assistant";
  content: string;
  blocks?: unknown[] | null;
}): Promise<ChatMessage> {
  return unwrap(await db().from("messages").insert(input).select("*").single<ChatMessage>());
}

export async function recentMessages(userId: string, limit = 40): Promise<ChatMessage[]> {
  const rows = unwrap(
    await db()
      .from("messages")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<ChatMessage[]>()
  );
  return rows.reverse();
}

// ---------- check-ins ----------

export async function addCheckIn(input: {
  user_id: string;
  goal_id?: string | null;
  mood: number;
  note: string;
  coach_reply: string;
}): Promise<CheckIn> {
  return unwrap(await db().from("checkins").insert(input).select("*").single<CheckIn>());
}

export async function recentCheckIns(userId: string, limit = 30): Promise<CheckIn[]> {
  return unwrap(
    await db()
      .from("checkins")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<CheckIn[]>()
  );
}

/** Consecutive days (ending today or yesterday) with at least one check-in. */
export function computeStreak(checkIns: CheckIn[], timezone: string): number {
  const days = new Set(
    checkIns.map((c) =>
      new Date(c.created_at).toLocaleDateString("en-CA", { timeZone: timezone })
    )
  );
  let streak = 0;
  const cursor = new Date();
  // Allow the streak to survive if today's check-in hasn't happened yet.
  const today = cursor.toLocaleDateString("en-CA", { timeZone: timezone });
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  for (;;) {
    const key = cursor.toLocaleDateString("en-CA", { timeZone: timezone });
    if (!days.has(key)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ---------- memories ----------

/** Normalize memory text for duplicate comparison: lowercase, strip
 *  punctuation, collapse whitespace. */
function normalizeMemory(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Token-set Jaccard similarity of two normalized strings (0..1). */
function memorySimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const ta = a.split(" ").filter(Boolean);
  const tb = b.split(" ").filter(Boolean);
  const sa = Array.from(new Set(ta));
  const sb = new Set(tb);
  if (sa.length === 0 || sb.size === 0) return 0;
  const inter = sa.filter((t) => sb.has(t)).length;
  return inter / (sa.length + sb.size - inter);
}

/**
 * Save a durable memory, skipping near-duplicates. If an existing memory for
 * the same user is an exact normalized match or ≥ 0.82 token-similar, we keep
 * the existing row instead of inserting a second copy (returns it unchanged).
 */
export async function saveMemory(input: {
  user_id: string;
  kind: Memory["kind"];
  content: string;
}): Promise<{ memory: Memory; created: boolean }> {
  const incoming = normalizeMemory(input.content);
  if (incoming) {
    const existing = unwrap(
      await db()
        .from("memories")
        .select("*")
        .eq("user_id", input.user_id)
        .order("created_at", { ascending: false })
        .limit(400)
        .returns<Memory[]>()
    );
    const dup = existing.find((m) => memorySimilarity(normalizeMemory(m.content), incoming) >= 0.82);
    if (dup) return { memory: dup, created: false };
  }
  const memory = unwrap(await db().from("memories").insert(input).select("*").single<Memory>());
  return { memory, created: true };
}

export async function listMemories(userId: string, limit = 200): Promise<Memory[]> {
  return unwrap(
    await db()
      .from("memories")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<Memory[]>()
  );
}

export async function deleteMemory(userId: string, id: string): Promise<void> {
  const res = await db().from("memories").delete().eq("id", id).eq("user_id", userId);
  if (res.error) throw new Error(res.error.message);
}

// ---------- push subscriptions ----------

export async function savePushSubscription(input: {
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<void> {
  const res = await db()
    .from("push_subscriptions")
    .upsert(input, { onConflict: "endpoint" });
  if (res.error) throw new Error(res.error.message);
}

export async function listPushSubscriptions(userId: string) {
  return unwrap(
    await db().from("push_subscriptions").select("*").eq("user_id", userId).returns<
      Array<{ id: string; endpoint: string; p256dh: string; auth: string }>
    >()
  );
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await db().from("push_subscriptions").delete().eq("endpoint", endpoint);
}

// ---------- scheduled events (timers / reminders / nudges) ----------

export async function createScheduledEvent(input: {
  user_id: string;
  goal_id?: string | null;
  kind: EventKind;
  label: string;
  summary?: string;
  debrief_prompt?: string;
  fire_at: string;
  hold_if_busy?: boolean;
}): Promise<ScheduledEvent> {
  return unwrap(
    await db().from("scheduled_events").insert(input).select("*").single<ScheduledEvent>()
  );
}

/** Pending events for a user, soonest first — powers the chat timer badge. */
export async function listActiveEvents(userId: string): Promise<ScheduledEvent[]> {
  return unwrap(
    await db()
      .from("scheduled_events")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "pending")
      .order("fire_at", { ascending: true })
      .returns<ScheduledEvent[]>()
  );
}

export async function getEvent(userId: string, id: string): Promise<ScheduledEvent | null> {
  const res = await db()
    .from("scheduled_events")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle<ScheduledEvent>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** All pending events whose time has arrived (across all users). */
export async function listDueEvents(nowIso: string): Promise<ScheduledEvent[]> {
  return unwrap(
    await db()
      .from("scheduled_events")
      .select("*")
      .eq("status", "pending")
      .lte("fire_at", nowIso)
      .order("fire_at", { ascending: true })
      .returns<ScheduledEvent[]>()
  );
}

/**
 * Atomically claim a pending event by flipping it to 'fired'. Returns the row
 * if this caller won the transition, or null if it was already claimed —
 * so the cron sweeper and the client's fire-on-zero can't double-fire.
 */
export async function claimEvent(id: string): Promise<ScheduledEvent | null> {
  const res = await db()
    .from("scheduled_events")
    .update({ status: "fired", fired_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending")
    .select("*")
    .maybeSingle<ScheduledEvent>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function cancelEvent(userId: string, id: string): Promise<void> {
  const res = await db()
    .from("scheduled_events")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending");
  if (res.error) throw new Error(res.error.message);
}

// ---------- power list (daily action plan) ----------

export async function getPowerTasks(userId: string, planDate: string): Promise<PowerTask[]> {
  return unwrap(
    await db()
      .from("power_tasks")
      .select("*")
      .eq("user_id", userId)
      .eq("plan_date", planDate)
      .order("position", { ascending: true })
      .returns<PowerTask[]>()
  );
}

export async function getPowerTasksBetween(
  userId: string,
  fromDate: string,
  toDate: string
): Promise<PowerTask[]> {
  return unwrap(
    await db()
      .from("power_tasks")
      .select("*")
      .eq("user_id", userId)
      .gte("plan_date", fromDate)
      .lte("plan_date", toDate)
      .order("plan_date", { ascending: true })
      .order("position", { ascending: true })
      .returns<PowerTask[]>()
  );
}

export interface PowerListItem {
  title: string;
  goal_id?: string | null;
  scheduled_time?: string | null;
  carried_over?: boolean;
}

/** Replace the whole Power List for a given day, and mark the day planned. */
export async function setPowerList(
  userId: string,
  planDate: string,
  items: PowerListItem[]
): Promise<PowerTask[]> {
  const client = db();
  const del = await client
    .from("power_tasks")
    .delete()
    .eq("user_id", userId)
    .eq("plan_date", planDate);
  if (del.error) throw new Error(del.error.message);
  await markDayPlanned(userId, planDate);
  if (items.length === 0) return [];
  return unwrap(
    await client
      .from("power_tasks")
      .insert(
        items.map((item, i) => ({
          user_id: userId,
          plan_date: planDate,
          position: i,
          title: item.title,
          goal_id: item.goal_id ?? null,
          scheduled_time: item.scheduled_time ?? null,
          carried_over: item.carried_over ?? false,
        }))
      )
      .select("*")
      .returns<PowerTask[]>()
  );
}

export async function addPowerTask(input: {
  user_id: string;
  plan_date: string;
  title: string;
  goal_id?: string | null;
  scheduled_time?: string | null;
}): Promise<PowerTask> {
  const existing = await getPowerTasks(input.user_id, input.plan_date);
  const row = await unwrap(
    await db()
      .from("power_tasks")
      .insert({
        user_id: input.user_id,
        plan_date: input.plan_date,
        title: input.title,
        goal_id: input.goal_id ?? null,
        scheduled_time: input.scheduled_time ?? null,
        position: existing.length,
      })
      .select("*")
      .single<PowerTask>()
  );
  await markDayPlanned(input.user_id, input.plan_date);
  return row;
}

export async function updatePowerTask(
  userId: string,
  id: string,
  patch: { completed?: boolean; title?: string; scheduled_time?: string | null }
): Promise<PowerTask> {
  const full: Record<string, unknown> = { ...patch };
  if (patch.completed !== undefined) {
    full.completed_at = patch.completed ? new Date().toISOString() : null;
  }
  return unwrap(
    await db()
      .from("power_tasks")
      .update(full)
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single<PowerTask>()
  );
}

export async function deletePowerTask(userId: string, id: string): Promise<void> {
  const res = await db().from("power_tasks").delete().eq("id", id).eq("user_id", userId);
  if (res.error) throw new Error(res.error.message);
}

// ---------- power days (win/loss lifecycle) ----------

export async function getPowerDay(userId: string, planDate: string): Promise<PowerDay | null> {
  const res = await db()
    .from("power_days")
    .select("*")
    .eq("user_id", userId)
    .eq("plan_date", planDate)
    .maybeSingle<PowerDay>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function getPowerDaysBetween(
  userId: string,
  fromDate: string,
  toDate: string
): Promise<PowerDay[]> {
  return unwrap(
    await db()
      .from("power_days")
      .select("*")
      .eq("user_id", userId)
      .gte("plan_date", fromDate)
      .lte("plan_date", toDate)
      .order("plan_date", { ascending: true })
      .returns<PowerDay[]>()
  );
}

/** Mark a day as planned without clobbering an already-resolved (won/lost/pending) status. */
export async function markDayPlanned(userId: string, planDate: string): Promise<void> {
  const existing = await getPowerDay(userId, planDate);
  const nowIso = new Date().toISOString();
  if (!existing) {
    const res = await db()
      .from("power_days")
      .insert({ user_id: userId, plan_date: planDate, status: "planned", planned_at: nowIso });
    if (res.error) throw new Error(res.error.message);
  } else if (existing.status === "planned") {
    const res = await db().from("power_days").update({ planned_at: nowIso }).eq("id", existing.id);
    if (res.error) throw new Error(res.error.message);
  }
}

/** Review a day: score it won (100%) or lost from its task completion, and stamp reviewed_at. */
export async function reviewPowerDay(
  userId: string,
  planDate: string
): Promise<{ status: PowerDayStatus; done: number; total: number }> {
  const tasks = await getPowerTasks(userId, planDate);
  const total = tasks.length;
  const done = tasks.filter((t) => t.completed).length;
  const status: PowerDayStatus = total > 0 && done === total ? "won" : "lost";
  const nowIso = new Date().toISOString();
  const existing = await getPowerDay(userId, planDate);
  if (existing) {
    const res = await db()
      .from("power_days")
      .update({ status, reviewed_at: nowIso })
      .eq("id", existing.id);
    if (res.error) throw new Error(res.error.message);
  } else {
    const res = await db().from("power_days").insert({
      user_id: userId,
      plan_date: planDate,
      status,
      planned_at: nowIso,
      reviewed_at: nowIso,
    });
    if (res.error) throw new Error(res.error.message);
  }
  return { status, done, total };
}

/**
 * Consecutive won days ending at the most recent resolved day.
 * - "won" increments the streak.
 * - today in progress, or a finished-but-unreviewed ("pending"/"planned") day,
 *   is transparent: it neither counts nor breaks — this is the "freeze at
 *   pending" behavior.
 * - "lost" or an unplanned (missing) day breaks the streak.
 */
export function computeDayStreak(days: PowerDay[], todayStr: string): number {
  const byDate = new Map(days.map((d) => [d.plan_date, d.status]));
  let streak = 0;
  const cursor = new Date(`${todayStr}T00:00:00`);
  for (let i = 0; i < 400; i++) {
    const key = cursor.toLocaleDateString("en-CA");
    const status = byDate.get(key);
    const isToday = key === todayStr;
    if (status === "won") {
      streak += 1;
    } else if (isToday || status === "pending" || status === "planned") {
      // in progress or awaiting review — freeze, don't break
    } else {
      break; // lost or unplanned day ends the streak
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Consecutive resolved-and-lost days working backwards from before today. */
export function computeConsecutiveLosses(days: PowerDay[], todayStr: string): number {
  const resolved = days
    .filter((d) => d.plan_date < todayStr && (d.status === "won" || d.status === "lost"))
    .sort((a, b) => (a.plan_date < b.plan_date ? 1 : -1));
  let losses = 0;
  for (const d of resolved) {
    if (d.status !== "lost") break;
    losses += 1;
  }
  return losses;
}

/**
 * Copy a day's still-incomplete tasks into a target day as carried-over tasks,
 * skipping any whose title already exists on the target. Returns the new tasks.
 */
export async function carryOverIncomplete(
  userId: string,
  fromDate: string,
  toDate: string
): Promise<PowerTask[]> {
  const [source, target] = await Promise.all([
    getPowerTasks(userId, fromDate),
    getPowerTasks(userId, toDate),
  ]);
  const have = new Set(target.map((t) => t.title.trim().toLowerCase()));
  const toCarry = source.filter((t) => !t.completed && !have.has(t.title.trim().toLowerCase()));
  if (toCarry.length === 0) return [];
  const base = target.length;
  const carried = unwrap(
    await db()
      .from("power_tasks")
      .insert(
        toCarry.map((t, i) => ({
          user_id: userId,
          plan_date: toDate,
          position: base + i,
          title: t.title,
          goal_id: t.goal_id,
          scheduled_time: t.scheduled_time,
          carried_over: true,
        }))
      )
      .select("*")
      .returns<PowerTask[]>()
  );
  await markDayPlanned(userId, toDate);
  return carried;
}

export async function listUsers(): Promise<PublicUser[]> {
  return unwrap(
    await db()
      .from("users")
      .select("id,email,name,coach_style,allow_profanity,checkin_hour,bedtime,wake_time,last_evening_ritual,last_morning_ritual,onboarded,timezone,created_at")
      .returns<PublicUser[]>()
  );
}

/** Past days (before `beforeDate`) that are still unresolved — for the pending/auto-fail sweep. */
export async function listPowerDaysToResolve(userId: string, beforeDate: string): Promise<PowerDay[]> {
  return unwrap(
    await db()
      .from("power_days")
      .select("*")
      .eq("user_id", userId)
      .lt("plan_date", beforeDate)
      .in("status", ["planned", "pending"])
      .returns<PowerDay[]>()
  );
}

export async function setPowerDayStatus(
  userId: string,
  planDate: string,
  status: PowerDayStatus
): Promise<void> {
  const res = await db()
    .from("power_days")
    .update({ status })
    .eq("user_id", userId)
    .eq("plan_date", planDate);
  if (res.error) throw new Error(res.error.message);
}

export async function usersForCheckinHour(utcNow: Date): Promise<PublicUser[]> {
  // Fetch all users, filter by their local hour matching their checkin_hour.
  const users = unwrap(
    await db()
      .from("users")
      .select("id,email,name,coach_style,allow_profanity,checkin_hour,bedtime,wake_time,last_evening_ritual,last_morning_ritual,onboarded,timezone,created_at")
      .returns<PublicUser[]>()
  );
  return users.filter((u) => {
    try {
      const hour = parseInt(
        utcNow.toLocaleString("en-US", { timeZone: u.timezone, hour: "2-digit", hour12: false }),
        10
      );
      return hour === u.checkin_hour;
    } catch {
      return false;
    }
  });
}

// ---------- usage cap ----------

export async function recordUsage(userId: string, kind: string): Promise<void> {
  const res = await db().from("usage_events").insert({ user_id: userId, kind });
  if (res.error) throw new Error(res.error.message);
}

/** Restrict a usage query to some kinds (`only`) or everything but some kinds (`except`). */
export interface KindFilter {
  only?: string[];
  except?: string[];
}

export async function countUsageSince(
  userId: string,
  sinceIso: string,
  kinds: KindFilter = {}
): Promise<number> {
  let q = db()
    .from("usage_events")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", sinceIso);
  if (kinds.only) q = q.in("kind", kinds.only);
  if (kinds.except) q = q.not("kind", "in", `(${kinds.except.join(",")})`);
  const res = await q;
  if (res.error) throw new Error(res.error.message);
  return res.count ?? 0;
}

export async function earliestUsageSince(
  userId: string,
  sinceIso: string,
  kinds: KindFilter = {}
): Promise<string | null> {
  let q = db()
    .from("usage_events")
    .select("created_at")
    .eq("user_id", userId)
    .gte("created_at", sinceIso);
  if (kinds.only) q = q.in("kind", kinds.only);
  if (kinds.except) q = q.not("kind", "in", `(${kinds.except.join(",")})`);
  const res = await q
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ created_at: string }>();
  if (res.error) throw new Error(res.error.message);
  return res.data?.created_at ?? null;
}

// ---------- password reset ----------

export async function createPasswordReset(input: {
  user_id: string;
  token_hash: string;
  expires_at: string;
}): Promise<void> {
  const res = await db().from("password_resets").insert(input);
  if (res.error) throw new Error(res.error.message);
}

/**
 * Atomically claim a valid (unused, unexpired) reset token. The conditional
 * UPDATE is the single-use guarantee: two concurrent requests can't both win.
 * Returns the owning user id, or null if the token is invalid/used/expired.
 */
export async function claimPasswordReset(tokenHash: string): Promise<string | null> {
  const res = await db()
    .from("password_resets")
    .update({ used_at: new Date().toISOString() })
    .eq("token_hash", tokenHash)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id")
    .maybeSingle<{ user_id: string }>();
  if (res.error) throw new Error(res.error.message);
  return res.data?.user_id ?? null;
}

/** Void any other outstanding reset links for this user. */
export async function voidPasswordResets(userId: string): Promise<void> {
  const res = await db()
    .from("password_resets")
    .update({ used_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("used_at", null);
  if (res.error) throw new Error(res.error.message);
}

export async function setPasswordHash(userId: string, passwordHash: string): Promise<void> {
  const res = await db().from("users").update({ password_hash: passwordHash }).eq("id", userId);
  if (res.error) throw new Error(res.error.message);
}

// ---------- password reset requests ----------

export interface ResetRequest {
  id: string;
  user_id: string;
  created_at: string;
  name: string;
  email: string;
}

/**
 * Record a "forgot password" request. Returns false (and writes nothing) if the
 * user already has an open request from the last hour, so a visitor mashing the
 * button can't flood the admin with notifications.
 */
export async function createResetRequest(userId: string): Promise<boolean> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const open = await db()
    .from("password_reset_requests")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("handled_at", null)
    .gte("created_at", since);
  if (open.error) throw new Error(open.error.message);
  if ((open.count ?? 0) > 0) return false;
  const ins = await db().from("password_reset_requests").insert({ user_id: userId });
  if (ins.error) throw new Error(ins.error.message);
  return true;
}

export async function listPendingResetRequests(): Promise<ResetRequest[]> {
  const res = await db()
    .from("password_reset_requests")
    .select("id,user_id,created_at,users(name,email)")
    .is("handled_at", null)
    .order("created_at", { ascending: false })
    .limit(20)
    .returns<
      Array<{ id: string; user_id: string; created_at: string; users: { name: string; email: string } | null }>
    >();
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? [])
    .filter((r) => r.users)
    .map((r) => ({
      id: r.id,
      user_id: r.user_id,
      created_at: r.created_at,
      name: r.users!.name,
      email: r.users!.email,
    }));
}

export async function markResetRequestsHandled(userId: string): Promise<void> {
  const res = await db()
    .from("password_reset_requests")
    .update({ handled_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("handled_at", null);
  if (res.error) throw new Error(res.error.message);
}

// ---------- admin recovery throttle ----------

export async function countRecentRecoveryFailures(sinceIso: string): Promise<number> {
  const res = await db()
    .from("recovery_attempts")
    .select("id", { count: "exact", head: true })
    .gte("created_at", sinceIso);
  if (res.error) throw new Error(res.error.message);
  return res.count ?? 0;
}

export async function recordRecoveryFailure(): Promise<void> {
  const res = await db().from("recovery_attempts").insert({});
  if (res.error) throw new Error(res.error.message);
}

// ---------- inactivity / proactive throttle ----------

/**
 * When the user last did something themselves: a chat message, a completed or
 * hand-added Power List task, or a check-in. Carried-over tasks and anything the
 * coach sent are deliberately NOT counted — they happen without the user.
 * `engaged` is false if they have NEVER done any of those; `at` is then the
 * fallback (account creation).
 */
export async function lastUserActivityAt(
  userId: string,
  fallbackIso: string
): Promise<{ at: string; engaged: boolean }> {
  const c = db();
  const [msg, done, added, checkin] = await Promise.all([
    c
      .from("messages")
      .select("created_at")
      .eq("user_id", userId)
      .eq("role", "user")
      .neq("content", "") // tool_result rows are stored as role=user with empty text
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ created_at: string }>(),
    c
      .from("power_tasks")
      .select("completed_at")
      .eq("user_id", userId)
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ completed_at: string }>(),
    c
      .from("power_tasks")
      .select("created_at")
      .eq("user_id", userId)
      .eq("carried_over", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ created_at: string }>(),
    c
      .from("checkins")
      .select("created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ created_at: string }>(),
  ]);
  for (const r of [msg, done, added, checkin]) if (r.error) throw new Error(r.error.message);
  const real = [
    msg.data?.created_at,
    done.data?.completed_at,
    added.data?.created_at,
    checkin.data?.created_at,
  ].filter((t): t is string => !!t);
  // Never acted: measure idleness from signup, on the stricter "never engaged" track.
  if (real.length === 0) return { at: fallbackIso, engaged: false };
  return {
    at: real.reduce((a, b) => (new Date(a).getTime() >= new Date(b).getTime() ? a : b)),
    engaged: true,
  };
}

export async function getProactiveState(
  userId: string
): Promise<{ last_proactive_at: string | null; inactivity_stage: number }> {
  const res = await db()
    .from("users")
    .select("last_proactive_at,inactivity_stage")
    .eq("id", userId)
    .single<{ last_proactive_at: string | null; inactivity_stage: number }>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function setProactiveState(
  userId: string,
  patch: { last_proactive_at?: string; inactivity_stage?: number }
): Promise<void> {
  const res = await db().from("users").update(patch).eq("id", userId);
  if (res.error) throw new Error(res.error.message);
}

// ---------- admin: user activity overview ----------

export interface UserActivityRow {
  user_id: string;
  name: string;
  email: string;
  created_at: string;
  onboarded: boolean;
  coach_style: string;
  invite_code: string | null;
  inactivity_stage: number;
  last_active: string;
  engaged: boolean;
  msgs_sent: number;
  coach_msgs: number;
  goals: number;
  power_tasks: number;
  power_done: number;
  memories: number;
  push_devices: number;
  ai_24h: number;
  ai_total: number;
}

/** Counts and timestamps only — never message content. */
export async function adminUserActivity(): Promise<UserActivityRow[]> {
  const res = await db().rpc("admin_user_activity");
  if (res.error) throw new Error(res.error.message);
  // Postgres bigint comes back as number through PostgREST for these small counts.
  return (res.data ?? []) as UserActivityRow[];
}

// ---------- notes (bug reports / change requests) ----------

export interface Note {
  id: string;
  user_id: string;
  author_name: string;
  page: string;
  body: string;
  created_at: string;
  done_at: string | null;
}

export async function createNote(input: {
  user_id: string;
  author_name: string;
  page: string;
  body: string;
}): Promise<Note> {
  return unwrap(await db().from("notes").insert(input).select("*").single<Note>());
}

/** A user's own notes, or every user's when `all` (admin only — the caller checks). */
export async function listNotes(userId: string, all: boolean): Promise<Note[]> {
  let q = db().from("notes").select("*").order("created_at", { ascending: false }).limit(200);
  if (!all) q = q.eq("user_id", userId);
  return unwrap(await q.returns<Note[]>());
}

/** Delete a note. Scoped to the owner unless `any` (admin). Returns whether a row went. */
export async function deleteNote(userId: string, id: string, any: boolean): Promise<boolean> {
  let q = db().from("notes").delete().eq("id", id);
  if (!any) q = q.eq("user_id", userId);
  const res = await q.select("id");
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []).length > 0;
}

/** Mark a note done/not done. Scoped to the owner unless `any` (admin). */
export async function setNoteDone(
  userId: string,
  id: string,
  done: boolean,
  any: boolean
): Promise<Note | null> {
  let q = db()
    .from("notes")
    .update({ done_at: done ? new Date().toISOString() : null })
    .eq("id", id);
  if (!any) q = q.eq("user_id", userId);
  const res = await q.select("*").maybeSingle<Note>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** Other notes this user saved since `sinceIso` — used to avoid a push per note in a burst. */
export async function countOtherRecentNotes(userId: string, excludeId: string, sinceIso: string): Promise<number> {
  const res = await db()
    .from("notes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("id", excludeId)
    .gte("created_at", sinceIso);
  if (res.error) throw new Error(res.error.message);
  return res.count ?? 0;
}

// ---------- waitlist (public landing page) ----------

export interface WaitlistEntry {
  id: string;
  email: string;
  wants_beta: boolean;
  wants_v1: boolean;
  created_at: string;
}

/** Add an email to the waitlist. Signing up again adds releases, never removes them. */
export async function joinWaitlist(input: {
  email: string;
  beta: boolean;
  v1: boolean;
  ipHash: string | null;
}): Promise<void> {
  const res = await db().from("waitlist").insert({
    email: input.email,
    wants_beta: input.beta,
    wants_v1: input.v1,
    ip_hash: input.ipHash,
  });
  if (!res.error) return;
  if (res.error.code !== "23505") throw new Error(res.error.message);

  // Already on the list: turn on whatever they just picked.
  const patch: { wants_beta?: true; wants_v1?: true } = {};
  if (input.beta) patch.wants_beta = true;
  if (input.v1) patch.wants_v1 = true;
  const upd = await db().from("waitlist").update(patch).eq("email", input.email);
  if (upd.error) throw new Error(upd.error.message);
}

/** How many new emails one visitor (by hashed IP) has added since `sinceIso`. */
export async function countRecentWaitlistJoins(ipHash: string, sinceIso: string): Promise<number> {
  const res = await db()
    .from("waitlist")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gte("created_at", sinceIso);
  if (res.error) throw new Error(res.error.message);
  return res.count ?? 0;
}

export async function listWaitlist(): Promise<WaitlistEntry[]> {
  // Supabase returns at most 1,000 rows per request, so page through them all:
  // the launch email is sent from this list and must not miss the earliest people.
  const PAGE = 1000;
  const all: WaitlistEntry[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = unwrap(
      await db()
        .from("waitlist")
        .select("id, email, wants_beta, wants_v1, created_at")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1)
        .returns<WaitlistEntry[]>()
    );
    all.push(...rows);
    if (rows.length < PAGE) return all;
  }
}

// ---------- connected calendars ----------

export interface CalendarConnection {
  user_id: string;
  provider: "apple";
  account: string;
  /** Encrypted by lib/calendar/crypto. */
  secret_enc: string;
  home_url: string;
  addresses: string[];
  calendars: Array<{ url: string; name: string; writable: boolean; shared: boolean }>;
  calendars_synced_at: string;
  default_calendar: string | null;
  status: "active" | "expired";
  created_at: string;
}

export async function getCalendarConnection(userId: string): Promise<CalendarConnection | null> {
  const res = await db()
    .from("calendar_connections")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "apple")
    .maybeSingle<CalendarConnection>();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function saveCalendarConnection(row: Omit<CalendarConnection, "created_at">): Promise<void> {
  const res = await db().from("calendar_connections").upsert(row, { onConflict: "user_id,provider" });
  if (res.error) throw new Error(res.error.message);
}

export async function updateCalendarConnection(
  userId: string,
  patch: Partial<Pick<CalendarConnection, "calendars" | "calendars_synced_at" | "default_calendar" | "status">>
): Promise<void> {
  const res = await db().from("calendar_connections").update(patch).eq("user_id", userId).eq("provider", "apple");
  if (res.error) throw new Error(res.error.message);
}

export async function deleteCalendarConnection(userId: string): Promise<void> {
  const res = await db().from("calendar_connections").delete().eq("user_id", userId).eq("provider", "apple");
  if (res.error) throw new Error(res.error.message);
}

/** Push a due check-in back, unless something else already fired or cancelled it. */
export async function holdEvent(event: ScheduledEvent, untilIso: string): Promise<void> {
  const res = await db()
    .from("scheduled_events")
    .update({ fire_at: untilIso, held_from: event.held_from ?? event.fire_at })
    .eq("id", event.id)
    .eq("status", "pending");
  if (res.error) throw new Error(res.error.message);
}
