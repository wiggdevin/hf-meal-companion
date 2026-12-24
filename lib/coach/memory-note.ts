/** What a coach message shows about the memory: what became of each fact of the turn, and the facts it asks about first. */
import { z } from "zod";
import { FACT_MAX, FACT_TOPICS, MEMORY_STATUSES } from "@/lib/coach/account-memory";

const words = z.string().min(1).max(FACT_MAX), rev = z.number().int().positive();
/** `coach_save_turn_memory` writes these on the message, in the transaction that stored the facts. */
const noteSchema = z.object({ id: z.uuid(), op: z.enum(["add", "replace", "remove"]), status: z.enum(MEMORY_STATUSES), rev: rev.nullish(), body: words.nullish() });
const askSchema = z.object({ id: z.uuid(), topic: z.enum(FACT_TOPICS), text: words, replaces: z.object({ id: z.uuid(), rev }).optional() });
export type MemoryAsk = z.infer<typeof askSchema>;
export type MemoryNote = { id: string; did: "remembered" | "updated" | "forgot" | "known" | "full"; text: string; rev: number | null };
export type MessageMemory = { notes: MemoryNote[]; asks: MemoryAsk[]; failed: boolean };
const DID = { add: "remembered", replace: "updated", remove: "forgot" } as const;

function noteOf(item: unknown): MemoryNote[] {
  const p = noteSchema.safeParse(item);
  if (!p.success || !p.data.body) return [];
  const { id, op, status, body } = p.data;
  const did = status === "kept" ? DID[op] : status === "known" || status === "full" ? status : null;
  return did ? [{ id, did, text: body, rev: p.data.rev ?? null }] : [];
}
const listOf = (v: unknown): unknown[] => Array.isArray(v) ? v.slice(0, 8) : [];

/** `memoryTried` without `memory`: the turn had facts to store and the write did not happen. */
export function messageMemory(calls: Record<string, unknown> | null): MessageMemory | null {
  const notes = listOf(calls?.memory).flatMap(noteOf), failed = calls?.memoryTried === true && !Array.isArray(calls.memory);
  const asks = listOf(calls?.memoryAsk).flatMap((item) => { const p = askSchema.safeParse(item); return p.success ? [p.data] : []; });
  return notes.length || asks.length || failed ? { notes, asks, failed } : null;
}
