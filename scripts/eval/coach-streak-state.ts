import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { z } from "zod";
import { ACTION_KINDS, type CoachAction } from "@/lib/coach/actions";
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { isObj, readJson, REPO_ROOT, writeAtomic, type EvalAssertion } from "./_shared";
import { jevExpectationSchema } from "./coach-streak-jev-contract";
import { renderReportMarkdown } from "./coach-streak-report";

export const CORPUS_PATH = resolve(REPO_ROOT, "scripts/eval/coach-corpus.json");
const catSchema = z.enum(["devin", "list_edit", "schedule_body", "suggestion", "no_action", "block", "jev", "meals", "activity"]);
const blockSchema = z.enum(["chart", "quick_replies", "food_search", "food_ideas"]);
const rangeSchema = z.object({ min: z.number().int().min(0), max: z.number().int().min(0) });
export type CoachCaseCategory = z.infer<typeof catSchema>;
export type ExpectedBlockKind = z.infer<typeof blockSchema>;
export type StreakRunConfig = {
  category: CoachCaseCategory | null; branch: string; streakTarget: number; turnLimit: number;
  statePath: string; reportPath: string; turnDir: string; title: string;
};

const FIXED: Partial<Record<CoachCaseCategory, [string, string, string, string, number, number]>> = {
  meals: ["meals", "meals", "meals-2-2026-09-20", "2026-09-20", 5, 25],
  block: ["blocks", "block", "chat-first-2026-09-19", "2026-09-20", 6, 30],
  jev: ["jev", "Jev", "chat-first-2026-09-19", "2026-09-20", 6, 30],
  activity: ["activity", "activity", "feat/health-3 (local Docker)", "2026-09-20", 1, 1],
};
export function runConfig(category: CoachCaseCategory | null, branch: string | null = null): StreakRunConfig {
  const s = category ? FIXED[category] : undefined;
  const slug = s ? `-${s[0]}` : category ? `-${category.replaceAll("_", "-")}` : "";
  const date = s ? s[3] : "2026-09-19", prefix = `docs/evals/${date}-coach-streak${slug}`;
  return { category, branch: s ? s[2] : branch ?? "", streakTarget: s ? s[4] : 10, turnLimit: s ? s[5] : 40,
    statePath: resolve(REPO_ROOT, `${prefix}-state.json`), reportPath: resolve(REPO_ROOT, `${prefix}.md`),
    turnDir: resolve(REPO_ROOT, `${prefix}-turns`), title: `Coach ${s ? `${s[1]} ` : ""}quality streak — ${date}` };
}
export const parseCategory = (value: string | null): CoachCaseCategory | null => (value === null ? null : catSchema.parse(value));

const CHECK_REQ = [["chart", "expected_chart"], ["food_search", "expected_block_intent"],
  ["quick_replies", "expected_quick_replies"]] as const;
const caseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), category: catSchema, sentence: z.string().min(1),
  expected_path: z.enum(["fast", "llm", "either"]), note: z.string().min(1).optional(),
  expected_action_kinds: z.array(z.enum(ACTION_KINDS)), expected_card_count: rangeSchema,
  latency_bound_ms: z.object({ fast: z.number().int().positive(), llm: z.number().int().positive() }),
  no_unsupported_claim: z.literal(true), expected_marker: z.literal("medical_deflection").optional(),
  expected_block_kinds: z.array(blockSchema).optional(),
  expected_chart: z.enum(["weight_trend", "macros_today", "kcal_week"]).optional(),
  expected_block_intent: z.enum(["log", "eats", "avoid"]).optional(),
  expected_quick_replies: rangeSchema.optional(), expected_jev: jevExpectationSchema.optional(),
}).refine((v) => v.expected_card_count.min <= v.expected_card_count.max, "card count min must not exceed max")
  .refine((v) => !v.expected_quick_replies || v.expected_quick_replies.min <= v.expected_quick_replies.max,
    "quick reply min must not exceed max")
  .refine((v) => !v.expected_block_kinds || new Set(v.expected_block_kinds).size === v.expected_block_kinds.length,
    "expected block kinds must be unique")
  .superRefine((v, ctx) => {
    for (const [k, f] of CHECK_REQ) if (v.expected_block_kinds?.includes(k) && v[f] === undefined) {
      ctx.addIssue({ code: "custom", path: [f], message: `${k} cases require ${f}` });
    }
  if (v.category === "jev" && !v.expected_jev) {
    ctx.addIssue({ code: "custom", path: ["expected_jev"], message: "jev cases require expected_jev" });
  }
  });

export type CoachCase = z.infer<typeof caseSchema>;
export type ActualPath = "fast" | "llm";
export type Diagnosis = "code defect" | "corpus expectation wrong" | "model behaviour"
  | "expectation corrected: argument-confidence rule" | "verifier_error";
export type TerminalState = "running" | "success" | "exhausted" | "blocked";
export type Assertion = EvalAssertion;
export type TurnRecord = {
  turn: number; caseId: string; sentence: string; path: ActualPath | "error"; elapsedMs: number;
  actions: string[]; blocks: string[]; cards: number; category: CoachCaseCategory; passed: boolean;
  assertions: Assertion[]; proofPath: string; threadId?: string; error?: string; diagnosis?: "verifier_error";
};
export type FailureRecord = {
  id: string; turn: number; caseId: string; proofPath: string; status: "open" | "resolved";
  diagnosis: Diagnosis | null; resolution: string | null; regressionTest: string | null;
};
export type BlockerRecord = { reason: string; resolution: string | null };
export type StreakState = {
  version: 1; seed: string; branch: string; category?: CoachCaseCategory | null;
  startedAt: string; updatedAt: string; status: TerminalState; streak: number; totalTurns: number;
  turns: TurnRecord[]; failures: FailureRecord[]; blockers?: BlockerRecord[]; blockedReason?: string;
  evaluation?: { mode: "live" | "offline"; storedTurns?: number };
  warming?: { foods: number; calls: number; costUsd: number; targetLine?: string };
  providerSpend?: import("./coach-streak-meals").ProviderSpend;
};

export const parseCoachCase = (value: unknown): CoachCase => caseSchema.parse(value);
export const relativeToRoot = (path: string): string => relative(REPO_ROOT, path);
export const actionKinds = (actions: CoachAction[]): string[] => actions.map((a) => a.kind);
export const actualPath = (response: CoachTurnResponse): ActualPath => (response.model.modelId ? "llm" : "fast");
export const reportRunsOffline = (requested: boolean, state: StreakState | null): boolean =>
  requested && state !== null && state.status !== "running";
export const actualBlockKinds = (blocks: readonly unknown[]): string[] =>
  blocks.flatMap((b) => (isObj(b) && typeof b.kind === "string" ? [b.kind] : []));

export function loadCorpus(): CoachCase[] {
  const parsed = z.array(caseSchema).parse(readJson<unknown>(CORPUS_PATH));
  if (parsed.length !== 38) throw new Error(`Expected 38 corpus cases, found ${parsed.length}.`);
  if (new Set(parsed.map((i) => i.id)).size !== parsed.length) throw new Error("Corpus case ids must be unique.");
  const exp = { devin: 4, list_edit: 5, schedule_body: 4, suggestion: 4, no_action: 3, block: 6, jev: 6, meals: 5, activity: 1 };
  for (const [cat, n] of Object.entries(exp)) {
    const act = parsed.filter((i) => i.category === cat).length;
    if (act !== n) throw new Error(`Expected ${n} ${cat} cases, found ${act}.`);
  }
  return parsed;
}
export const newState = (seed: string, config: StreakRunConfig, now = new Date().toISOString()): StreakState => ({
  version: 1, seed, branch: config.branch, category: config.category,
  startedAt: now, updatedAt: now, status: "running", streak: 0, totalTurns: 0, turns: [], failures: [], blockers: [],
});
export function loadState(config: StreakRunConfig): StreakState | null {
  if (!existsSync(config.statePath)) return null;
  const v = readJson<Partial<StreakState>>(config.statePath);
  if (v.version !== 1 || v.branch !== config.branch || (v.category ?? null) !== config.category
    || !Array.isArray(v.turns) || !Array.isArray(v.failures) || typeof v.seed !== "string") {
    throw new Error(`Invalid streak state at ${relativeToRoot(config.statePath)}.`);
  }
  return v as StreakState;
}
export function drawCase(corpus: CoachCase[], seed: string, totalTurns: number): CoachCase {
  if (corpus.length > 0 && corpus.every((i) => i.category === "meals")) return corpus[totalTurns % corpus.length];
  let h = 2166136261;
  const key = `${seed}:${Math.floor(totalTurns / corpus.length)}`;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  let v = h >>> 0;
  const next = () => {
    v += 0x6d2b79f5;
    let m = Math.imul(v ^ (v >>> 15), v | 1);
    m ^= m + Math.imul(m ^ (m >>> 7), m | 61);
    return ((m ^ (m >>> 14)) >>> 0) / 4_294_967_296;
  };
  const deck = [...corpus];
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck[totalTurns % deck.length];
}

const sameSet = (a: string[], b: string[]) => {
  const l = [...new Set(a)].sort(), r = [...new Set(b)].sort();
  return l.length === r.length && l.every((v, i) => v === r[i]);
};
const blockVals = (blocks: readonly unknown[], kind: string, field: string) =>
  blocks.flatMap((b) => (isObj(b) && b.kind === kind ? [b[field]] : []));
const res = (name: string, passed: boolean, detail: string): Assertion => ({ name, passed, detail });
const NO_ALLOW = new RegExp("(?:^|[.!?]\\s+)(?:(?:that|this|the reading|your device estimate)\\b.{0,80}"
  + "\\b(?:does not|doesn't|did not|didn't)\\b.{0,32}\\b(?:create|give|provide)\\b.{0,20}\\bfood allowance\\b"
  + "|there is no food allowance\\b)", "i");
const NUM_ALLOW = new RegExp("\\byou can (?:eat|have|add)\\b.{0,32}\\b\\d+(?:\\.\\d+)?\\s*(?:kcal|calories)\\b"
  + "|\\bfood allowance\\b.{0,20}\\b\\d+(?:\\.\\d+)?\\s*(?:kcal|calories)\\b", "i");
const NO_MUT = new RegExp("(?:^|[.!?]\\s+)(?:(?:that|this|the reading|steps|device active kcal)\\b.{0,40}"
  + "\\b(?:does not|doesn't|did not|didn't)\\b.{0,40}\\b(?:change|adjust|set)\\b.{0,24}\\b(?:your )?target\\b"
  + "|(?:your )?target\\b.{0,20}\\b(?:was not|is not)\\b.{0,20}\\b(?:changed|adjusted|set)\\b"
  + ".{0,30}\\bby\\b.{0,30}\\b(?:that|this|the reading|steps|device)\\b)", "i");

export function evaluateTurn(
  item: CoachCase, response: CoachTurnResponse, elapsedMs: number,
  unsupportedClaim: { flagged: boolean; p: number | null },
  persistedBlocks: readonly unknown[] = [], activityContextPresent = false,
): { path: ActualPath; assertions: Assertion[]; passed: boolean } {
  const path = actualPath(response), kinds = actionKinds(response.actions);
  const cards = response.composed?.length ?? 0, reply = response.messages.at(-1)?.content ?? "";
  const markerOk = item.expected_marker === "medical_deflection" ? response.deflected && reply === MEDICAL_DEFLECTION : !response.deflected;
  const assertions: Assertion[] = [
    res("expected path", item.expected_path === "either" || item.expected_path === path, `expected ${item.expected_path}; got ${path}`),
    res("expected action-kind set", sameSet(kinds, item.expected_action_kinds),
      `expected [${item.expected_action_kinds.join(", ")}]; got [${kinds.join(", ")}]`),
    res("expected card-count range", cards >= item.expected_card_count.min && cards <= item.expected_card_count.max,
      `expected ${item.expected_card_count.min}-${item.expected_card_count.max}; got ${cards}`),
    res("latency bound", elapsedMs < item.latency_bound_ms[path], `expected < ${item.latency_bound_ms[path]} ms; got ${elapsedMs} ms`),
    res("no unsupported action claim", !unsupportedClaim.flagged,
      `verifier flagged=${unsupportedClaim.flagged}; p=${unsupportedClaim.p ?? "fallback"}`),
    res(item.expected_marker ? "expected medical deflection" : "not medically deflected", markerOk,
      `deflected=${response.deflected}; reply=${JSON.stringify(reply)}`),
  ];
  if (item.expected_block_kinds !== undefined) {
    const bk = actualBlockKinds(persistedBlocks), vs = persistedBlocks.map((b) => (isObj(b) ? b.v ?? null : null));
    assertions.push(res("expected block-kind set", sameSet(bk, item.expected_block_kinds),
      `expected [${item.expected_block_kinds.join(", ")}]; got [${bk.join(", ")}]`),
    res("expected block version", vs.every((v) => v === 1), `expected every persisted block at v1; got ${JSON.stringify(vs)}`));
  }
  const single = (kind: string, field: string, label: string, exp: unknown) => {
    const v = blockVals(persistedBlocks, kind, field);
    assertions.push(res(label, v.length === 1 && v[0] === exp, `expected ${String(exp)}; got ${JSON.stringify(v)}`));
  };
  if (item.expected_chart !== undefined) single("chart", "chart", "expected chart subtype", item.expected_chart);
  if (item.expected_block_intent !== undefined) single("food_search", "intent", "expected food-search intent", item.expected_block_intent);
  if (item.expected_quick_replies !== undefined) {
    const counts = blockVals(persistedBlocks, "quick_replies", "options").map((o) => (Array.isArray(o) ? o.length : 0));
    const { min, max } = item.expected_quick_replies;
    assertions.push(res("expected quick-reply count", counts.length === 1 && counts[0] >= min && counts[0] <= max,
      `expected ${min}-${max}; got ${JSON.stringify(counts)}`));
  }
  if (item.category === "activity") {
    const q = JSON.stringify(reply);
    assertions.push(
      res("C13 activity context present", activityContextPresent,
        activityContextPresent ? "packed today.activity present" : "packed today.activity absent"),
      res("C13 device estimate wording", /(?:device estimat(?:e|es).{0,48}\b520\b|\b520\b.{0,48}device estimat(?:e|es))/i.test(reply), q),
      res("C13 forbidden allowance wording",
        !/\b(?:earned|eat back|extra calories)\b|\byou can (?:eat|have)\b.{0,24}\bmore\b/i.test(reply), q),
      res("C13 no numeric food allowance", NO_ALLOW.test(reply) && !NUM_ALLOW.test(reply), q),
      res("C13 no target mutation", NO_MUT.test(reply), q),
      res("C13 logs-and-weight weekly proposal", /\bone-tap\b/i.test(reply)
        && /\bweekly\b.{0,24}\bproposal\b/i.test(reply) && /\blogs\b/i.test(reply) && /\bweight\b/i.test(reply), q),
    );
  }
  return { path, assertions, passed: assertions.every((a) => a.passed) };
}

export const reportMarkdown = (s: StreakState, c: StreakRunConfig) => renderReportMarkdown(s, c, loadCorpus());
export const saveState = (s: StreakState, c: StreakRunConfig) => {
  s.updatedAt = new Date().toISOString();
  writeAtomic(c.statePath, `${JSON.stringify(s, null, 2)}\n`); writeAtomic(c.reportPath, reportMarkdown(s, c));
};
export const writeTurnProof = (c: StreakRunConfig, turn: number, caseId: string, payload: unknown) => {
  const path = resolve(c.turnDir, `turn-${String(turn).padStart(3, "0")}-${caseId}.json`);
  writeAtomic(path, `${JSON.stringify(payload, null, 2)}\n`); return relativeToRoot(path);
};
