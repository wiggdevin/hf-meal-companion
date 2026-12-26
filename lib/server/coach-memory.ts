/** The coach's memory of a person: the one place that reads and writes it (docs/specs/coach-account-memory.md). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { checkFact, FACT_TOPICS, FACTS_MAX, MEMORY_STATUSES, type CoachFact, type CoachMemory, type FactBasis, type FactTopic, type MemoryChange, type MemoryOp, type MemoryPattern, type MemoryStatus } from "@/lib/coach/account-memory";
import { sameFact } from "@/lib/coach/learn";
import { findPatterns, patternFact, patternFamily, PATTERN_WEEKS, PATTERNS_MAX } from "@/lib/coach/patterns";
import { localDateOf } from "@/lib/health/daily";
import { withoutManualCopies } from "@/lib/health/workouts";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { accountDay, addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { ok, lowerUuidSchema } from "@/lib/server/training-shared";
import { listWorkouts } from "@/lib/server/workouts";

const UNAVAILABLE = "The coach's memory is not available yet.", LOCKED = "55P03";
const revSchema = z.number().int().min(1).max(2_147_483_646), wordsSchema = z.string().max(1_000);
export const MEMORY_REQUEST_BYTES = 8 * 1024;
export const memoryChangeSchema: z.ZodType<MemoryChange> = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), id: lowerUuidSchema, text: wordsSchema }),
  z.strictObject({ op: z.literal("edit"), id: lowerUuidSchema, rev: revSchema, text: wordsSchema }),
  z.strictObject({ op: z.literal("remove"), id: lowerUuidSchema, rev: revSchema }),
  z.strictObject({ op: z.literal("undo"), id: lowerUuidSchema, rev: revSchema }),
  z.strictObject({ op: z.literal("keep"), id: lowerUuidSchema, topic: z.enum(FACT_TOPICS), text: wordsSchema, replaces: z.strictObject({ id: lowerUuidSchema, rev: revSchema }).optional() }),
  z.strictObject({ op: z.literal("pattern"), id: lowerUuidSchema, key: z.string().max(80).refine((key) => patternFact(key) !== null), keep: z.boolean() }),
  z.strictObject({ op: z.literal("clear") }),
  z.strictObject({ op: z.literal("learning"), on: z.boolean() }),
]);
const answerSchema = z.array(z.object({ status: z.enum(MEMORY_STATUSES) }));

type FactRow = { id: string; topic: FactTopic; body: string; basis: FactBasis; learned_at: string; rev: number };
const toFact = (r: FactRow): CoachFact => ({ id: r.id, topic: r.topic, text: r.body, basis: r.basis, learnedAt: r.learned_at, rev: r.rev });

export async function readCoachMemory(client: SupabaseClient, userId: string): Promise<CoachMemory> {
  const [settings, facts] = await Promise.all([
    client.from("coach_memory_settings").select("learning").eq("user_id", userId).maybeSingle(),
    client.from("coach_memories").select("id, topic, body, basis, learned_at, rev").eq("user_id", userId).eq("dismissed", false)
      .order("learned_at", { ascending: false }).order("id", { ascending: true }).limit(FACTS_MAX),
  ]);
  const off = (ok(settings, "coach memory switch", UNAVAILABLE) as { learning: boolean } | null)?.learning === false;
  const rows = (ok(facts, "coach memory read", UNAVAILABLE) ?? []) as unknown as FactRow[];
  return { learning: !off, facts: rows.filter((r) => FACT_TOPICS.includes(r.topic)).map(toFact) };
}

type KeyRow = { id: string; basis: FactBasis; pattern_key: string; dismissed: boolean; rev: number };
const readKeys = async (client: SupabaseClient, userId: string) => (ok(await client.from("coach_memories").select("id, basis, pattern_key, dismissed, rev")
  .eq("user_id", userId).not("pattern_key", "is", null).limit(1000), "coach memory read", UNAVAILABLE) ?? []) as unknown as KeyRow[];
const hourAt = (iso: string, tz: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));

/** Guesses from the logs of the last eight weeks, computed when read. Not one that was kept, turned down, or told in other words. */
export async function readPatterns(client: SupabaseClient, userId: string, memory: CoachMemory, now = new Date()): Promise<MemoryPattern[]> {
  if (!memory.learning) return [];
  const to = addIsoDays((await accountDay(client, userId, { purpose: "coach patterns", now })).date, -1), from = addIsoDays(to, 1 - 7 * PATTERN_WEEKS);
  const [{ holds }, keys, workouts, meals] = await Promise.all([readTargetEligibility(client, userId, to), readKeys(client, userId), listWorkouts(client, userId, from, to),
    readByDateChunks(from, to, async (start, end) => (ok(await client.from("log_entries").select("local_date, occasion").eq("user_id", userId).is("deleted_at", null)
      .gte("local_date", start).lte("local_date", end), "coach patterns read", UNAVAILABLE) ?? []) as { local_date: string; occasion: string | null }[])]);
  const known = new Set(keys.map((k) => k.pattern_key));
  return findPatterns({
    // A session logged by hand and also synced from a watch is one session.
    workouts: withoutManualCopies(workouts).filter((w) => w.modality !== "recovery").map((w) => ({ date: localDateOf(w.start, w.tz), hour: hourAt(w.start, w.tz) })),
    // Never a word about skipped meals to a person who told the app about an eating disorder.
    meals: holds.includes("eating_disorder") ? [] : meals.map((m) => ({ date: m.local_date, occasion: OCCASIONS.find((o): o is Occasion => o === m.occasion) ?? null })),
  }).filter((p) => !known.has(p.key) && !memory.facts.some((f) => sameFact(f.text, p.text))).slice(0, PATTERNS_MAX);
}

/** Answers the status of each op, in order. The words must have passed `checkFact`. */
export async function writeCoachMemory(admin: SupabaseClient, userId: string, ops: readonly MemoryOp[]): Promise<MemoryStatus[]> {
  const res = await admin.rpc("coach_memory_write", { p_user_id: userId, p_ops: ops });
  if (res.error?.code === LOCKED) throw new HttpError(503, "busy", "Another change is being saved. Try again.");
  const answers = answerSchema.safeParse(ok(res, "coach memory write", UNAVAILABLE, true));
  if (!answers.success || answers.data.length !== ops.length) throw new Error("coach memory write: unreadable answer");
  return answers.data.map((a) => a.status);
}

function words(text: string): string {
  const fact = checkFact(text);
  if (!fact.ok) throw new HttpError(422, `fact_${fact.why}`, "The coach does not keep this kind of fact.");
  return fact.text;
}

/** A change the person makes. `client` reads as the person, `admin` writes. */
export async function changeCoachMemory(client: SupabaseClient, admin: SupabaseClient, userId: string, change: MemoryChange): Promise<MemoryStatus> {
  if (change.op === "learning") {
    ok(await admin.from("coach_memory_settings").upsert({ user_id: userId, learning: change.on, updated_at: new Date().toISOString() }, { onConflict: "user_id" }), "coach memory switch", UNAVAILABLE);
    return "kept";
  }
  if (change.op === "clear") {
    ok(await admin.from("coach_memories").delete().eq("user_id", userId), "coach memory clear", UNAVAILABLE);
    return "kept";
  }
  // Off means off, for a tap on an older message or an older Settings page too.
  if (change.op === "add" || change.op === "keep" || change.op === "pattern") {
    const set = ok(await client.from("coach_memory_settings").select("learning").eq("user_id", userId).maybeSingle(), "coach memory switch", UNAVAILABLE) as { learning: boolean } | null;
    if (set?.learning === false) throw new HttpError(409, "memory_off", "The memory is off.");
  }
  if (change.op === "remove" || change.op === "undo") return (await writeCoachMemory(admin, userId, [change]))[0];
  if (change.op === "pattern") {
    const fact = patternFact(change.key); if (!fact) throw new HttpError(400, "bad_request", "No such pattern.");
    if (!change.keep) return (await writeCoachMemory(admin, userId, [{ op: "dismiss", id: change.id, pattern_key: change.key }]))[0];
    // The newer habit takes the place of the older one, unless the person wrote that one over. One that was turned down comes back on its own row.
    const keys = await readKeys(client, userId), refused = keys.find((k) => k.dismissed && k.pattern_key === change.key);
    const older = keys.filter((k) => !k.dismissed && k.basis === "pattern" && k.pattern_key !== change.key && patternFamily(k.pattern_key) === patternFamily(change.key));
    return (await writeCoachMemory(admin, userId, [...older.slice(0, 7).map((k) => ({ op: "remove" as const, id: k.id, rev: k.rev })),
      { op: "add", id: refused?.id ?? change.id, topic: fact.topic, body: fact.text, basis: "pattern", pattern_key: change.key }])).at(-1)!;
  }
  if (change.op === "keep") {
    // A forgotten pattern comes back under its key.
    const key = change.replaces ? undefined : (await readKeys(client, userId)).find((k) => k.id === change.id && k.dismissed)?.pattern_key;
    const said = { topic: change.topic, body: words(change.text), basis: "said" as const }, pattern = key ? patternFact(key) : null;
    // Under a key, only the pattern's own words are a pattern. Other words stay what the person said.
    if (key) return (await writeCoachMemory(admin, userId, [{ op: "add", id: change.id, ...said, ...(pattern?.text === said.body && { topic: pattern.topic, basis: "pattern" }), pattern_key: key }]))[0];
    return (await writeCoachMemory(admin, userId, [change.replaces ? { op: "replace", ...change.replaces, ...said } : { op: "add", id: change.id, ...said }]))[0];
  }
  const typed = { body: words(change.text), basis: "typed" as const };
  if (change.op === "add") return (await writeCoachMemory(admin, userId, [{ op: "add", id: change.id, topic: "life", ...typed }]))[0];
  const held = ok(await client.from("coach_memories").select("topic").eq("user_id", userId).eq("id", change.id).maybeSingle(), "coach memory read", UNAVAILABLE) as { topic: FactTopic } | null;
  return held ? (await writeCoachMemory(admin, userId, [{ op: "replace", id: change.id, rev: change.rev, topic: held.topic, ...typed }]))[0] : "gone";
}
