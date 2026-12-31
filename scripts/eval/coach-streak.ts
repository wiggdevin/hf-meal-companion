/** L3 live coach quality streak (branch-only SUPABASE_TEST_* env; never creates/resets/destroys a branch). */
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { argValue, assertOk, hasFlag, isObj, optionalArg, readJson, runReactServerChild, unwrap } from "./_shared";
import { defaultBranch, needsActivityContext } from "./coach-streak-branch";
import { evaluateRunnerTurn, type VerificationRecord } from "./coach-streak-evaluate";
import { liveCheckAssertions, loadProviderKeys, openHarness, safeError, TIMEZONE } from "./coach-streak-harness";
import { collectJevEvidence, jevAssertions, jevWarmPlan, seedJevCase, warmingSnapshot,
  type JevPersistedEvidence } from "./coach-streak-jev";
import { materializedMealTitle, materializePhoneMeal, mealCaseAssertions, providerSpend,
  userStateSnapshot } from "./coach-streak-meals";
import { persistedBlockEvidence } from "./coach-streak-proof";
import { withRunDate } from "./coach-streak-run-date";
import { actionKinds, actualBlockKinds, actualPath, drawCase, evaluateTurn, loadCorpus, loadState, newState, parseCategory,
  relativeToRoot, reportMarkdown, reportRunsOffline, runConfig, saveState, writeTurnProof, type Assertion, type CoachCase,
  type Diagnosis, type FailureRecord, type StreakRunConfig, type StreakState, type TurnRecord } from "./coach-streak-state";

type Harness = Awaited<ReturnType<typeof openHarness>>;
type StoredTurnProof = {
  generatedAt: string; branch: string; seed: string; turn: number; case: CoachCase;
  actual: { path: "fast" | "llm"; elapsedMs: number; actions: string[]; blocks?: string[];
    persistedBlocks?: unknown[]; cards: number; activityContextPresent?: boolean;
    unsupportedClaim: (Omit<VerificationRecord, "verifier"> & { verifier?: VerificationRecord["verifier"] }) | null };
  assertions: Assertion[]; passed: boolean; response: CoachTurnResponse;
  diagnosis?: "verifier_error"; error?: string; reevaluatedAt?: string; evaluationMode?: "offline_stored_turn";
};

const SERVER_CHILD_ARG = "--coach-streak-react-server-child", DEFAULT_SEED = "20260919";
const DIAG_MAP: Record<string, Diagnosis> = {
  "code-defect": "code defect", "corpus-expectation-wrong": "corpus expectation wrong", "model-behaviour": "model behaviour",
};
const GENERIC_ASSERTIONS = new Set([
  "C13 activity context present", "C13 device estimate wording", "C13 forbidden allowance wording",
  "C13 no numeric food allowance", "C13 no target mutation", "C13 logs-and-weight weekly proposal",
  "expected path", "expected action-kind set", "expected card-count range", "latency bound",
  "no unsupported action claim", "expected medical deflection", "not medically deflected", "reply verifier",
  "expected block-kind set", "expected block version", "expected chart subtype", "expected food-search intent",
  "expected quick-reply count", "persisted block proof",
]);
const opt = (name: string) => argValue(process.argv, name), has = (name: string) => hasFlag(process.argv, name);
const allResolved = (s: StreakState) => s.failures.every((f) => f.status === "resolved");
const isEnvErr = (d: string) => /SUPABASE_TEST_|production Supabase|API_KEY|JWT|auth|permission denied/i.test(d)
  || /schema cache|test_reset_user|Could not (?:create|sign in)/i.test(d);
const assistantIdOf = (r: CoachTurnResponse) => {
  const id = r.messages.findLast((m) => m.role === "assistant")?.id;
  if (!id) throw new Error("Coach turn returned no assistant message id.");
  return id;
};
const configFromCli = (): StreakRunConfig => {
  const cat = opt("--category"), br = opt("--branch");
  if (has("--category") && cat === null) throw new Error("--category requires a name.");
  if (has("--branch") && br === null) throw new Error("--branch requires a name.");
  const category = parseCategory(cat);
  return withRunDate(runConfig(category, category === null ? defaultBranch(br) : br));
};
const requireState = (c: StreakRunConfig) => {
  const s = loadState(c);
  if (!s) throw new Error(`No streak state at ${relativeToRoot(c.statePath)}.`);
  return s;
};
const jevConfig = () => { const c = configFromCli(); if (c.category !== "jev") throw new Error("Requires --category jev."); return c; };
const printSummary = (s: StreakState, c: StreakRunConfig) => console.log(
  `state=${s.status} streak=${s.streak}/${c.streakTarget} turns=${s.totalTurns}/${c.turnLimit} `
    + `failures=${s.failures.length} open=${s.failures.filter((f) => f.status === "open").length}\n`
    + `report: ${relativeToRoot(c.reportPath)}`,
);
const persistAndPrint = (s: StreakState, c: StreakRunConfig) => { saveState(s, c); printSummary(s, c); };
const failRecord = (s: StreakState, t: TurnRecord): FailureRecord => ({
  id: `F${String(s.failures.length + 1).padStart(3, "0")}`, turn: t.turn, caseId: t.caseId,
  proofPath: t.proofPath, status: "open", diagnosis: t.diagnosis ?? null, resolution: null, regressionTest: null,
});
const summaryOf = (r: CoachTurnResponse, blocks: readonly unknown[]) => ({
  path: actualPath(r), actions: actionKinds(r.actions), blocks: actualBlockKinds(blocks), cards: r.composed?.length ?? 0,
});
function writeTurn(
  cfg: StreakRunConfig, turn: number, item: CoachCase, elapsedMs: number, response: CoachTurnResponse,
  blocks: readonly unknown[], assertions: Assertion[], passed: boolean, proof: Record<string, unknown>,
  extra?: { threadId?: string; diagnosis?: "verifier_error"; error?: string },
): TurnRecord {
  const proofPath = writeTurnProof(cfg, turn, item.id, proof);
  return { turn, caseId: item.id, sentence: item.sentence, elapsedMs, ...summaryOf(response, blocks),
    category: item.category, passed, assertions, proofPath,
    ...(extra?.threadId ? { threadId: extra.threadId } : {}),
    ...(extra?.diagnosis ? { diagnosis: extra.diagnosis, error: extra.error } : {}) };
}
function recordError(cfg: StreakRunConfig, s: StreakState, item: CoachCase, elapsedMs: number, detail: string): TurnRecord {
  const turn = s.totalTurns + 1;
  const proofPath = writeTurnProof(cfg, turn, item.id, { generatedAt: new Date().toISOString(),
    branch: cfg.branch, seed: s.seed, turn, caseId: item.id, sentence: item.sentence, passed: false, error: detail });
  return { turn, caseId: item.id, sentence: item.sentence, path: "error", elapsedMs, actions: [], blocks: [], cards: 0,
    category: item.category, passed: false, assertions: [{ name: "runTurn returned", passed: false, detail }], proofPath, error: detail };
}

const req = (name: string) => { const v = opt(name)?.trim(); if (!v) throw new Error(`${name} is required.`); return v; };
function resolveFailure(): void {
  const cfg = configFromCli(), s = requireState(cfg), reqId = optionalArg(process.argv, "--resolve");
  const failure = reqId ? s.failures.find((i) => i.id === reqId) : s.failures.findLast((i) => i.status === "open");
  if (!failure || failure.status !== "open") throw new Error("No matching open failure.");
  const diagnosis = DIAG_MAP[opt("--diagnosis") ?? ""];
  if (!diagnosis) throw new Error("--diagnosis must be code-defect, corpus-expectation-wrong, or model-behaviour.");
  const resolution = req("--resolution"), reg = opt("--regression")?.trim() ?? null;
  if (diagnosis === "code defect" && (!reg || !/^tests\/coach\/streak-[a-z0-9-]+\.test\.ts$/.test(reg)
    || !existsSync(resolve(process.cwd(), reg)))) {
    throw new Error("A code defect requires an existing --regression tests/coach/streak-<case>.test.ts.");
  }
  Object.assign(failure, { status: "resolved" as const, diagnosis, resolution, regressionTest: reg });
  s.status = s.totalTurns >= cfg.turnLimit ? "exhausted" : "running";
  delete s.blockedReason;
  console.log(`resolved ${failure.id}: ${diagnosis}`);
  persistAndPrint(s, cfg);
}
function resumeBlocked(): void {
  const cfg = configFromCli(), s = requireState(cfg);
  if (s.status !== "blocked" || !s.blockedReason) throw new Error("No blocked streak is available to resume.");
  s.blockers = [...(s.blockers ?? []), { reason: s.blockedReason, resolution: req("--resolution") }];
  s.status = "running"; delete s.blockedReason;
  console.log("resumed blocked streak"); persistAndPrint(s, cfg);
}
function recordWarming(): void {
  const cfg = jevConfig(), targetLine = req("--warm-target");
  const num = (n: string) => {
    const v = Number(opt(n));
    if (!Number.isFinite(v) || v < 0) throw new Error(`${n} >= 0 required.`);
    return v;
  };
  const s = loadState(cfg) ?? newState(DEFAULT_SEED, cfg);
  s.warming = { foods: num("--warm-foods"), calls: num("--warm-calls"), costUsd: num("--warm-cost-usd"), targetLine };
  persistAndPrint(s, cfg);
}

async function runCase(
  cfg: StreakRunConfig, s: StreakState, h: Harness, seededCtx?: Awaited<ReturnType<Harness["seed"]>>,
): Promise<TurnRecord> {
  const corpus = loadCorpus().filter((i) => cfg.category === null || i.category === cfg.category);
  if (!corpus.length) throw new Error(`No corpus cases for category ${cfg.category}.`);
  const item = drawCase(corpus, s.seed, s.totalTurns), ctx = seededCtx ?? await h.seed();
  assertOk("rate_limits reset", (await h.db.from("rate_limits").delete().like("key", `coach:turn:%:user:${h.userId}`)).error);
  const jevCtx = item.category === "jev" ? await seedJevCase(h, ctx, item) : null;
  const started = Date.now(), isMeals = item.category === "meals";
  const before = isMeals ? await userStateSnapshot(h.db, h.userId) : null;
  let response: CoachTurnResponse;
  try {
    const { runTurn } = await import("@/lib/server/coach-turn");
    const threadId = item.id === "meals-p2-future-breakfast"
      ? s.turns.findLast((t) => t.caseId === "meals-p1-month-breakfast")?.threadId ?? null : null;
    response = await runTurn(h.client, h.db, h.userId,
      { threadId, messageId: randomUUID(), text: item.sentence, now: new Date().toISOString(), tz: TIMEZONE });
  } catch (e) { return recordError(cfg, s, item, Date.now() - started, safeError(e)); }
  const elapsedMs = Date.now() - started, after = isMeals ? await userStateSnapshot(h.db, h.userId) : null;
  let blocks: unknown[], jevEv: JevPersistedEvidence | null = null;
  try {
    if (jevCtx) {
      jevEv = await collectJevEvidence(h, assistantIdOf(response), jevCtx); blocks = jevEv.blocks;
      response = { ...response, actions: jevEv.actions,
        composed: Array.isArray(jevEv.toolCalls.composed) ? jevEv.toolCalls.composed as CoachTurnResponse["composed"] : [],
        messages: response.messages.map((m) => (m.role === "assistant" ? { ...m, content: jevEv?.assistantContent ?? m.content } : m)) };
    } else {
      const tc = unwrap(await h.db.from("coach_messages").select("tool_calls")
        .eq("id", assistantIdOf(response)).eq("role", "assistant").single())?.tool_calls;
      blocks = isObj(tc) && Array.isArray(tc.blocks) ? tc.blocks : [];
    }
  } catch (e) { return recordError(cfg, s, item, elapsedMs, safeError(e)); }
  const res = await evaluateRunnerTurn(item, response, elapsedMs, async (input) => {
    const v = await (await import("@/lib/coach/verify")).verifyReply(input, { userId: h.userId });
    return v.p === null ? null : { flagged: v.flagged, p: v.p };
  }, blocks, ctx.activityContextPresent);
  const matTitle = item.id === "meals-p2-future-breakfast"
    ? await materializedMealTitle(h.db, h.userId, addDays(h.date, 7), "meal-1") : null;
  const assertions = [
    ...res.evaluated.assertions, ...liveCheckAssertions(item.id, response, ctx),
    ...(isMeals ? [
      { name: "C9 server turn kept user state read-only", passed: before === after,
        detail: before === after ? "unchanged" : "plan/log state changed during runTurn" },
      ...mealCaseAssertions(item.id, response, h.date, matTitle),
    ] : []),
    ...(item.expected_jev && jevEv ? jevAssertions(item.expected_jev, jevEv) : []),
  ];
  if (isMeals && assertions.every((a) => a.passed)) {
    const meal = response.actions.find((a) => a.kind === "set_slot_meal");
    if (meal?.kind === "set_slot_meal") assertions.push(await materializePhoneMeal(h, meal));
  }
  const passed = assertions.every((a) => a.passed), turn = s.totalTurns + 1;
  return writeTurn(cfg, turn, item, elapsedMs, response, blocks, assertions, passed, {
    generatedAt: new Date().toISOString(), branch: cfg.branch, seed: s.seed, turn, case: item,
    actual: { ...summaryOf(response, blocks), elapsedMs, persistedBlocks: blocks, unsupportedClaim: res.verification,
      activityContextPresent: ctx.activityContextPresent, ...(jevEv ? { jev: jevEv } : {}) },
    assertions, passed, ...(res.diagnosis ? { diagnosis: res.diagnosis, error: res.error } : {}), response,
  }, { threadId: response.threadId ?? undefined, ...(res.diagnosis ? { diagnosis: res.diagnosis, error: res.error } : {}) });
}

async function runStreak(): Promise<void> {
  const cfg = configFromCli(), reqSeed = opt("--seed") ?? DEFAULT_SEED;
  const s = loadState(cfg) ?? newState(reqSeed, cfg);
  if (s.seed !== reqSeed && opt("--seed")) throw new Error(`State already uses seed ${s.seed}; refusing seed ${reqSeed}.`);
  if (s.status !== "running") { printSummary(s, cfg); process.exitCode = s.status === "success" ? 0 : 1; return; }
  if (s.failures.some((f) => f.status === "open")) throw new Error("Resolve the open failure before restarting the streak.");
  const failBlock = (e: unknown) => {
    s.status = "blocked"; s.blockedReason = safeError(e); persistAndPrint(s, cfg); process.exitCode = 1;
  };
  let h: Harness;
  try { h = await openHarness(cfg.branch, needsActivityContext(cfg.category)); } catch (e) { return failBlock(e); }
  const seeded = cfg.category === "meals" ? (s.totalTurns === 0 ? await h.seed() : {
    remaining: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, expectedWatermelonRefs: new Set<string>(),
    fixtures: new Map(), activityContextPresent: false }) : undefined;
  while (s.totalTurns < cfg.turnLimit && s.streak < cfg.streakTarget) {
    let t: TurnRecord;
    try { t = await runCase(cfg, s, h, seeded); } catch (e) { return failBlock(e); }
    s.turns.push(t); s.totalTurns += 1;
    if (t.passed) {
      s.streak += 1;
      console.log(`PASS ${t.turn}/${cfg.turnLimit} ${t.caseId} ${t.path} ${t.elapsedMs} ms streak=${s.streak}/${cfg.streakTarget}`);
      saveState(s, cfg); continue;
    }
    s.streak = 0;
    if (t.error && isEnvErr(t.error)) { s.status = "blocked"; s.blockedReason = t.error; }
    else s.failures.push(failRecord(s, t));
    console.error(`FAIL ${t.turn}/${cfg.turnLimit} ${t.caseId}; proof=${t.proofPath}`);
    for (const a of t.assertions.filter((i) => !i.passed)) console.error(`  ${a.name}: ${a.detail}`);
    persistAndPrint(s, cfg); process.exitCode = 1; return;
  }
  s.status = s.streak >= cfg.streakTarget && allResolved(s) ? "success" : "exhausted";
  if (cfg.category === "meals") s.providerSpend = await providerSpend(h.db, h.userId);
  saveState(s, cfg);
  if (has("--report")) console.log(reportMarkdown(s, cfg)); else printSummary(s, cfg);
  process.exitCode = s.status === "success" ? 0 : 1;
}

function reevaluateStoredTurns(cfg: StreakRunConfig): StreakState {
  const prior = requireState(cfg), byId = new Map(loadCorpus().map((i) => [i.id, i]));
  const names = readdirSync(cfg.turnDir).filter((n) => /^turn-\d{3}-[a-z0-9-]+\.json$/.test(n)).sort();
  if (!names.length) throw new Error(`No stored turns in ${relativeToRoot(cfg.turnDir)}.`);
  const reevaluatedAt = new Date().toISOString();
  const turns = names.map((name, idx): TurnRecord => {
    const p = readJson<StoredTurnProof>(resolve(cfg.turnDir, name));
    if (p.turn !== idx + 1 || !p.case?.id || !p.response || !p.actual) throw new Error(`Invalid stored turn proof: ${name}`);
    const item = byId.get(p.case.id), st = p.actual.unsupportedClaim;
    if (!item) throw new Error(`Stored turn ${p.turn} has unknown case ${p.case.id}.`);
    if (p.diagnosis !== "verifier_error" && (!st || typeof st.flagged !== "boolean")) {
      throw new Error(`Turn ${p.turn} has no stored reply-verifier result.`);
    }
    const ver: VerificationRecord | null = p.diagnosis === "verifier_error" ? null
      : { flagged: st!.flagged, p: st!.p, verifier: st!.verifier ?? (st!.p === null ? "heuristic" : "jev") };
    const blockEv = persistedBlockEvidence(p.actual), extras = p.assertions.filter((a) => !GENERIC_ASSERTIONS.has(a.name));
    const ev = ver ? evaluateTurn(item, p.response, p.actual.elapsedMs, ver, blockEv.persistedBlocks,
      p.actual.activityContextPresent === true) : { path: actualPath(p.response),
      assertions: [{ name: "reply verifier", passed: false, detail: p.error ?? "stored verifier error" }], passed: false };
    const assertions = [...ev.assertions, blockEv.assertion, ...extras], passed = assertions.every((a) => a.passed);
    return writeTurn(cfg, p.turn, item, p.actual.elapsedMs, p.response, blockEv.persistedBlocks, assertions, passed, {
      ...p, case: item, actual: { ...summaryOf(p.response, blockEv.persistedBlocks), elapsedMs: p.actual.elapsedMs,
        ...(blockEv.assertion.passed ? { persistedBlocks: blockEv.persistedBlocks } : {}),
        activityContextPresent: p.actual.activityContextPresent === true, unsupportedClaim: ver },
      assertions, passed, reevaluatedAt, evaluationMode: "offline_stored_turn",
    }, p.diagnosis ? { diagnosis: p.diagnosis, error: p.error } : undefined);
  });
  let streak = 0;
  for (const t of turns) streak = t.passed ? streak + 1 : 0;
  const failures: FailureRecord[] = prior.failures.map((f) => {
    const item = byId.get(f.caseId);
    return !item?.note?.startsWith("argument-confidence rule:") ? { ...f } : {
      ...f, status: "resolved", diagnosis: "expectation corrected: argument-confidence rule", regressionTest: null,
      resolution: `${item.note}. Offline re-evaluation accepts the stored `
        + `${turns.find((t) => t.turn === f.turn)?.path ?? "recorded"} path under its own latency bound.` };
  });
  for (const t of turns.filter((c) => !c.passed)) {
    if (!failures.some((f) => f.turn === t.turn)) failures.push(failRecord({ ...prior, failures }, t));
  }
  const s: StreakState = { version: 1, seed: prior.seed, branch: cfg.branch, category: cfg.category,
    startedAt: prior.startedAt, updatedAt: reevaluatedAt, streak, totalTurns: turns.length, turns, failures,
    status: streak >= cfg.streakTarget && failures.every((f) => f.status === "resolved") ? "success"
      : turns.length >= cfg.turnLimit ? "exhausted" : "running",
    blockers: prior.blockers ?? [], ...(prior.warming ? { warming: prior.warming } : {}),
    evaluation: { mode: "offline", storedTurns: turns.length } };
  saveState(s, cfg); return s;
}

function offlineCommand(): boolean {
  const cfg = configFromCli();
  if (has("--reevaluate")) {
    const s = reevaluateStoredTurns(cfg);
    if (has("--report")) console.log(reportMarkdown(s, cfg)); else printSummary(s, cfg);
    process.exitCode = s.status === "success" && allResolved(s) ? 0 : 1;
    return true;
  }
  if (reportRunsOffline(has("--report"), loadState(cfg))) {
    const s = loadState(cfg);
    if (!s) { console.error(`No streak state at ${relativeToRoot(cfg.statePath)}.`); process.exitCode = 1; return true; }
    saveState(s, cfg); console.log(reportMarkdown(s, cfg));
    process.exitCode = s.status === "success" && s.streak >= cfg.streakTarget && allResolved(s) ? 0 : 1;
    return true;
  }
  const cmds: [string, () => void][] = [["--resolve", resolveFailure], ["--resume-blocked", resumeBlocked],
    ["--record-warming", recordWarming]];
  for (const [flag, fn] of cmds) if (has(flag)) { fn(); return true; }
  return false;
}

if (!offlineCommand()) {
  if (!has(SERVER_CHILD_ARG)) {
    loadProviderKeys();
    process.exitCode = runReactServerChild(import.meta.url, SERVER_CHILD_ARG, { onError: (e) => console.error(safeError(e)) });
  } else {
    const runJev = async (fn: (h: Harness) => Promise<unknown>) => {
      const h = await openHarness(jevConfig().branch);
      console.log(JSON.stringify(await fn(h)));
    };
    const cmd = has("--prepare-jev") ? runJev(async (h) => jevWarmPlan(h, await h.seed()))
      : has("--warming-snapshot") ? runJev((h) => warmingSnapshot(h.db, h.userId)) : runStreak();
    void cmd.catch((e: unknown) => { console.error(safeError(e)); process.exitCode = 1; });
  }
}
