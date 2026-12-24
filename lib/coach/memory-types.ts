/** The shapes of the coach's memory, for the phone too: `account-memory.ts` has the word lists, which stay on the server. */
export const FACT_TOPICS = ["food", "schedule", "training", "goal", "budget", "style", "life", "health", "people"] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];
/** said: in a chat. typed: in Settings. pattern: seen in their logs and confirmed. */
export type FactBasis = "said" | "typed" | "pattern";
export type CoachFact = { id: string; topic: FactTopic; text: string; basis: FactBasis; learnedAt: string; rev: number };
export type CoachMemory = { learning: boolean; facts: CoachFact[] };
/** A habit that shows in the logs: a guess, until the person keeps it. `seen` says how often. */
export type MemoryPattern = { key: string; topic: FactTopic; text: string; seen: string };
export const FACT_MAX = 140, FACTS_MAX = 60;
/** A change the person makes, and what became of it. In Settings: add, edit, remove, clear, learning.
 *  Under a coach message: undo, and keep (yes to a fact it asked about, or a forgotten one back).
 *  For a pattern: keep it, or never offer it again. */
export type MemoryChange = { op: "add"; id: string; text: string } | { op: "edit"; id: string; rev: number; text: string }
  | { op: "remove"; id: string; rev: number } | { op: "undo"; id: string; rev: number } | { op: "clear" } | { op: "learning"; on: boolean }
  | { op: "keep"; id: string; topic: FactTopic; text: string; replaces?: { id: string; rev: number } }
  | { op: "pattern"; id: string; key: string; keep: boolean };
type FactWords = { topic: FactTopic; body: string; basis: FactBasis };
/** One write of `coach_memory_write`. The words must have passed `checkFact`. */
export type MemoryOp = ({ op: "add"; id: string; pattern_key?: string } & FactWords) | { op: "dismiss"; id: string; pattern_key: string } | ({ op: "replace"; id: string; rev: number } & FactWords) | { op: "remove" | "undo"; id: string; rev: number };
export const MEMORY_STATUSES = ["kept", "known", "full", "changed", "gone", "undone"] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];
export const FACT_PROBLEMS = ["empty", "long", "food_rule", "number", "instruction"] as const;
export type FactProblem = (typeof FACT_PROBLEMS)[number];
