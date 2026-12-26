/** The coach's memory of a person: the one place that reads and writes it (docs/specs/coach-account-memory.md). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { checkFact, FACT_TOPICS, FACTS_MAX, MEMORY_STATUSES, type CoachFact, type CoachMemory, type FactBasis, type FactTopic, type MemoryChange, type MemoryStatus } from "@/lib/coach/account-memory";
import { HttpError } from "@/lib/server/auth";
import { ok, lowerUuidSchema } from "@/lib/server/training-shared";

const UNAVAILABLE = "The coach's memory is not available yet.", LOCKED = "55P03";
const revSchema = z.number().int().min(1).max(2_147_483_646), wordsSchema = z.string().max(1_000);
export const MEMORY_REQUEST_BYTES = 8 * 1024;
export const memoryChangeSchema: z.ZodType<MemoryChange> = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), id: lowerUuidSchema, text: wordsSchema }),
  z.strictObject({ op: z.literal("edit"), id: lowerUuidSchema, rev: revSchema, text: wordsSchema }),
  z.strictObject({ op: z.literal("remove"), id: lowerUuidSchema, rev: revSchema }),
  z.strictObject({ op: z.literal("undo"), id: lowerUuidSchema, rev: revSchema }),
  z.strictObject({ op: z.literal("keep"), id: lowerUuidSchema, topic: z.enum(FACT_TOPICS), text: wordsSchema, replaces: z.strictObject({ id: lowerUuidSchema, rev: revSchema }).optional() }),
  z.strictObject({ op: z.literal("clear") }),
  z.strictObject({ op: z.literal("learning"), on: z.boolean() }),
]);
type FactWords = { topic: FactTopic; body: string; basis: FactBasis };
export type MemoryOp = ({ op: "add"; id: string } & FactWords) | ({ op: "replace"; id: string; rev: number } & FactWords) | { op: "remove" | "undo"; id: string; rev: number };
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
  if (change.op === "add" || change.op === "keep") {
    const set = ok(await client.from("coach_memory_settings").select("learning").eq("user_id", userId).maybeSingle(), "coach memory switch", UNAVAILABLE) as { learning: boolean } | null;
    if (set?.learning === false) throw new HttpError(409, "memory_off", "The memory is off.");
  }
  if (change.op === "remove" || change.op === "undo") return (await writeCoachMemory(admin, userId, [change]))[0];
  if (change.op === "keep") {
    const said = { topic: change.topic, body: words(change.text), basis: "said" as const };
    return (await writeCoachMemory(admin, userId, [change.replaces ? { op: "replace", ...change.replaces, ...said } : { op: "add", id: change.id, ...said }]))[0];
  }
  const typed = { body: words(change.text), basis: "typed" as const };
  if (change.op === "add") return (await writeCoachMemory(admin, userId, [{ op: "add", id: change.id, topic: "life", ...typed }]))[0];
  const held = ok(await client.from("coach_memories").select("topic").eq("user_id", userId).eq("id", change.id).maybeSingle(), "coach memory read", UNAVAILABLE) as { topic: FactTopic } | null;
  return held ? (await writeCoachMemory(admin, userId, [{ op: "replace", id: change.id, rev: change.rev, topic: held.topic, ...typed }]))[0] : "gone";
}
