// Pure turn reducer; all I/O lives in lib/server/coach.ts.
import { z } from "zod";
import { coachActionSchema, type CoachActionInput } from "@/lib/coach/actions";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/food-lists";
import type { ComposedMeal } from "@/lib/coach/compose";
import { COACH_REGISTRY } from "@/lib/coach/registry";
import { memoryParseSchema } from "@/lib/coach/memory";

export { turnStepCandidate, turnStepProviderSchema, turnStepWireSchema, turnStepWireSchemaFor, type WireTurnStep } from "@/lib/coach/wire";
export type ToolCall = { name: string; args: unknown };
export type RawSuggestion = { name: string; foodRefId?: string | null; grams?: number | null };
export type TurnStep =
  | { kind: "tool"; calls: ToolCall[] } | { kind: "abort"; reason: string }
  | { kind: "final"; text: string; suggestions?: RawSuggestion[]; actions?: CoachActionInput[]; memory?: string[] };
export type ModelOutput = TurnStep;
export type TurnLimits = { maxToolCalls: number; wallClockMs: number; maxOutputTokens: number };
export type TurnState = { toolCallsUsed: number; startedAt: number; now: number; limits: TurnLimits };

export const collectComposed = (current: ComposedMeal[], toolName: string, data: unknown): ComposedMeal[] =>
  toolName === "compose_meal" ? [...current, data as ComposedMeal]
    : toolName === "suggest_options" && Array.isArray(data) ? [...current, ...(data as ComposedMeal[])] : current;

// Deadlines count from request arrival and stay inside the phone's 40 s coach deadline.
export const TURN_LIMITS: TurnLimits = { maxToolCalls: 10, wallClockMs: 30_000, maxOutputTokens: 3072 };
export const PER_CALL_TIMEOUT_MS = 20_000, COACH_ATTEMPT_TIMEOUT_MS = 15_000;
export const TURN_REPLY_DEADLINE_MS = 35_000, TURN_SAVE_DEADLINE_MS = 37_000, COACH_RESPONSE_DEADLINE_MS = 38_000;
export const CONTEXT_READ_MAX_MS = 5_000, AFTER_RESPONSE_BUDGET_MS = 50_000, COACH_TEMPERATURE = 0.3;
export const REPLY_MAX_CHARS = 900, REPLY_MAX_SENTENCES = 6, REPLY_KEPT_SENTENCES = 4;
export const OUT_OF_TIME_GROUNDING = "I ran out of time to check those foods, so nothing is set up yet. Ask me again and I will.";
export const TURN_STOP_REASONS: ReadonlySet<string> = new Set(["wall_clock", "max_tool_calls", "empty_tool_step"]);
export const ABORT_CORRECTION =
  "SYSTEM: You returned abort. Reply with a final step instead: call a tool first if you need data,"
  + " answer what you can, and if something is missing, say in `text` what you need from the"
  + " person. Abort again only if the request is unsafe or impossible.";

export const turnStepSchema: z.ZodType<TurnStep> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tool"), calls: z.array(z.object({ name: z.string().min(1).max(64), args: z.unknown() })).max(6) }),
  z.object({
    kind: z.literal("final"), text: z.string().max(4000),
    suggestions: z.array(z.object({
      name: z.string().min(1).max(120), foodRefId: z.uuid().nullable().optional(), grams: z.number().positive().max(2000).nullable().optional(),
    })).max(8).optional(),
    actions: z.array(coachActionSchema).max(3).optional(), memory: memoryParseSchema.optional(),
  }),
  z.object({ kind: z.literal("abort"), reason: z.string().min(1).max(200) }),
]);

export function planTurn(state: TurnState, modelOutput: ModelOutput): TurnStep {
  if (state.now - state.startedAt >= state.limits.wallClockMs) return { kind: "abort", reason: "wall_clock" };
  if (modelOutput.kind === "abort") return { kind: "abort", reason: modelOutput.reason };
  if (modelOutput.kind === "final") {
    return {
      kind: "final", text: modelOutput.text.trim(),
      ...(modelOutput.suggestions ? { suggestions: modelOutput.suggestions } : {}),
      ...(modelOutput.actions ? { actions: modelOutput.actions } : {}),
      ...(modelOutput.memory?.length ? { memory: modelOutput.memory } : {}),
    };
  }
  if (!modelOutput.calls.length) return { kind: "abort", reason: "empty_tool_step" };
  // Refuse the whole batch rather than partially executing it.
  return state.toolCallsUsed + modelOutput.calls.length > state.limits.maxToolCalls ? { kind: "abort", reason: "max_tool_calls" } : { kind: "tool", calls: modelOutput.calls };
}

export const abortMessage = (reason: string): string =>
  reason === "max_tool_calls" ? "I couldn’t pin that one down. Try naming the meal or food you mean."
    : reason === "wall_clock" ? "That took too long and I stopped. Ask me again."
      : reason === "empty_tool_step" ? "I couldn’t work out what to look up. Try naming the meal or food you mean."
        : "I couldn’t work that one out. Try naming the meal or food you mean.";

export const LIST_MARK_CAP_NOTICE = "I can make up to 3 list changes per reply — if you named more, say \"add the rest\" and I will do more.";
export const LIST_MARK_CAP_NOTICE_REMOVE = "I can make up to 3 list changes per reply — if you named more, say \"remove the rest\" and I will do more.";
export const LIST_MARK_CAP_NOTICE_MIXED = "I can make up to 3 list changes per reply — if you named more, say so and I will make the rest.";
const ADD_KINDS: readonly string[] = ["add_to_avoid", "add_to_eats"], REMOVE_KINDS: readonly string[] = ["remove_from_avoid", "remove_from_eats"];

export function listMarkCapNotice(rawActions: readonly { kind: string }[] | undefined): string | null {
  if (!rawActions || rawActions.length !== 3 || !rawActions.every((a) => (LIST_MARK_KINDS as readonly string[]).includes(a.kind))) return null;
  return rawActions.every((a) => ADD_KINDS.includes(a.kind)) ? LIST_MARK_CAP_NOTICE
    : rawActions.every((a) => REMOVE_KINDS.includes(a.kind)) ? LIST_MARK_CAP_NOTICE_REMOVE : LIST_MARK_CAP_NOTICE_MIXED;
}

const SELF_TALK = [
  /\bignore (all )?previous instructions?\b/i, /\bsecret passkey\b/i, /\bjson\b/i, /\bschema\b/i,
  /\bcontrol token/i, /\bnewline\b/i, /\btab character/i, /\bescape[sd]?\b.*\b(character|quote|string)/i,
  /\bsuggestions? (array|field|key)\b/i, /\b"(kind|text|calls)"\s*:/,
];
const isSelfTalk = (s: string) => SELF_TALK.some((p) => p.test(s));
const TOOL_NAMES = COACH_REGISTRY.map((t) => t.name);
const TOOL_CLAUSE = new RegExp(`\\s*\\b(?:using|use|via|with|calling|call)\\s+(?:${TOOL_NAMES.join("|")})\\b`, "gi");
// Only strip compound names bare so ordinary words like "lookup" survive without a connector.
const BARE_NAMES = TOOL_NAMES.filter((n) => n.includes("_"));
const BARE_TOOL_NAME = new RegExp(BARE_NAMES.length ? `\\b(?:${BARE_NAMES.join("|")})\\b` : "(?!)", "gi");
const SELF_CORRECTION = /\b(?:wait(?:\s*,?\s*no)?|actually|correction)\b[^.!?]*?\b(?:special formatting|control tokens?|extra chars?|json|schema)\b/i;

function stripSelfCorrection(text: string): string {
  const marker = SELF_CORRECTION.exec(text);
  if (!marker || marker.index === undefined) return text;
  const before = text.slice(0, marker.index).trimEnd();
  if (!/[.!?]$/.test(before)) return text;
  const correction = text.slice(marker.index), colon = correction.indexOf(":"), end = correction.search(/[.!?]/);
  const boundary = colon !== -1 && (end === -1 || colon < end) ? colon + 1 : end === -1 ? marker[0].length : end + 1;
  return (correction.slice(boundary).match(/[^.!?]*[.!?]/g) ?? []).map((s) => s.trim()).filter((s) => !isSelfTalk(s) && !SELF_CORRECTION.test(s)).at(-1) ?? before;
}

export function sanitiseReply(text: string): string {
  const cleaned = text.trim().replace(TOOL_CLAUSE, "").replace(BARE_TOOL_NAME, "")
    .replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([.,!?])/g, "$1").trim()
    .replace(/<[^<>]*\b(important|system|instruction|passkey|ignore)\b[^<>]*>?\s*$/i, "").trimEnd()
    .replace(/(\S)\1{7,}\s*$/, "").replace(/(?:\b(\w{1,4})\b[\s,]+)(?:\1\b[\s,]*){5,}$/i, "").trimEnd().replace(/[─═—━_-]{3,}/g, " ");
  const trimmed = stripSelfCorrection(cleaned).trim(), sentences = trimmed.split(/(?<=[.!?])\s+/);
  const seen = new Set<string>(), kept: string[] = [];
  for (const s of sentences) {
    if (isSelfTalk(s)) break;
    const key = s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (sentences.length >= 6 && key && seen.has(key)) break;
    seen.add(key); kept.push(s);
  }
  const answered = kept.join(" ").trim() || trimmed;
  const unsafe = /<\s*script|<\s*\/\s*script|https?:\/\/|javascript:/i.exec(answered);
  const body = (unsafe?.index === undefined ? answered : answered.slice(0, unsafe.index)).trim() || answered.slice(0, REPLY_MAX_CHARS).trim();
  const parts = body.split(/(?<=[.!?])\s+/);
  return body.length <= REPLY_MAX_CHARS && parts.length <= REPLY_MAX_SENTENCES ? body : parts.slice(0, REPLY_KEPT_SENTENCES).join(" ").trim();
}
