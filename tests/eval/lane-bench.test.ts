import "../helpers/attested-env";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generateStructured, type GenerateDeps } from "@/lib/ai/adapter";
import { coachTurnPayload } from "@/lib/ai/gemini-payloads";
import { CUISINES } from "@/lib/foods/universe/vocabulary";
import { memoryAdmin } from "@/scripts/eval/lane-bench/memory-admin";
import { beatsIncumbent, isCorrect, percentile, summarise, type Attempt, type Expect, type LaneRow } from "@/scripts/eval/lane-bench/score";
import { labelRows, scoreSheet } from "@/scripts/eval/universe-plates-sheet";

const ROOT = path.resolve(__dirname, "../..");
const FIXTURES = path.join(ROOT, "scripts/eval/lane-bench/fixtures.json");
const REPORT_JSON = path.join(ROOT, "docs/evals/2026-09-23-lane-bench.json");
const REPORT_MD = path.join(ROOT, "docs/evals/2026-09-23-lane-bench.md");
const readFixtures = () => JSON.parse(readFileSync(FIXTURES, "utf8")) as Record<string, { cases: { id: string; expect: Expect }[] }>;
const KCAL = { chart: "kcal_week" as const, points: [["Mon", 1800], ["Tue", 2000]] as [string, number][],
  unit: "kcal", label: ["kcal", "calorie"] };
const PTS = [{ x: "Mon", y: 1800 }, { x: "Tue", y: 2000 }];
const blk = (caption: string, label = "kcal eaten", points = PTS, unit = "kcal", expPts = KCAL.points) =>
  isCorrect({ ...KCAL, points: expPts }, { chart: "kcal_week", series: [{ label, points }], unit, caption });
const row = (over: Partial<LaneRow>): LaneRow => ({
  lane: "ui", model: "m", n: 10, p50Ms: 500, p95Ms: 1000, schemaValidRate: 1, accuracy: 0.9,
  costUsd: 0, costPerCallUsd: 0, unknownCost: 0, ...over,
});
function rescoreTokens(): string[] {
  const m = readFileSync(path.join(ROOT, "scripts/eval/lane-bench.ts"), "utf8")
    .match(/\*\s+(pnpm exec tsx.*--rescore.*)\\\s*\n\s*\*\s+\[--rescored-at ([^\]]+)\]/);
  if (!m) throw new Error("lane-bench.ts's --rescore doc command has changed shape");
  const toks = m[1].trim().split(/\s+/);
  expect(toks.slice(0, 3)).toEqual(["pnpm", "exec", "tsx"]);
  return [...toks.slice(3), "--rescored-at", m[2]];
}

describe("lane bench scoring", () => {
  it("scores percentiles, scalars, charts, replies, capture items, summaries, gates, and coach_tools", () => {
    expect([percentile([5, 1, 4, 2, 3], 50), percentile([5, 1, 4, 2, 3], 95), percentile([], 95)]).toEqual([3, 5, 0]);
    for (const [e, v, w] of [
      [{ number: 550 }, { answer: "550 left", value: 550 }, true],
      [{ number: 550 }, { answer: "You have 5500 left", value: 5500 }, false],
      [{ number: 550 }, { answer: "550", value: "550" }, true], [{ number: 550 }, { answer: "550", value: "550 kcal" }, false],
      [{ number: 550 }, { answer: "5500", value: "5500" }, false], [{ number: 2000 }, { answer: "2,000", value: "2,000" }, true],
      [{ boolean: true }, { value: false }, false], [{ boolean: true }, { answer: "Yes", value: true }, true],
      [{ boolean: true }, { answer: "Yes", value: "true" }, true],
      [{ boolean: true }, { answer: "Yes", value: "yes, but not really" }, false],
      [{ word: "lunch" }, { answer: "Lunch", value: " Lunch " }, true],
      [{ word: "lunch" }, { answer: "lunch and dinner", value: "lunch and dinner" }, false],
    ] as [Expect, unknown, boolean][]) expect(isCorrect(e, v)).toBe(w);

    const okC = "Mon was 1800 and Tue 2,000.";
    const wed = [...PTS, { x: "Wed", y: 2000 }], wedE: [string, number][] = [["Mon", 1800], ["Tue", 2000], ["Wed", 2000]];
    const flat = [{ x: "Mon", y: 2000 }, { x: "Tue", y: 2000 }], flatE: [string, number][] = [["Mon", 2000], ["Tue", 2000]];
    for (const [got, want] of [
      [blk(okC), true], [blk(okC, "kcal eaten", [{ x: "Mon", y: 1800 }, { x: "Tue", y: 2100 }]), false],
      [blk(okC, "kcal eaten", [{ x: "Tue", y: 2000 }, { x: "Mon", y: 1800 }]), false],
      [blk(okC, "kcal eaten", [{ x: "Mon", y: 1800 }]), false], [blk(okC, "kcal eaten", PTS, "g"), false],
      [blk("You ate 5000 kcal on Monday."), false], [blk(okC, "steps"), false],
      [blk("Mon was 2000 kcal and Tue was 1800 kcal."), false],
      [blk("Mon was 2000 kcal and Tue was 1800 kcal.", "Calories burned"), false],
      [blk("Calories ranged from 1800 to 2000 this week."), true],
      [blk(okC, "Calorie intake"), true], [blk(okC, "kcal eaten"), true], [blk(okC, "Calories"), true],
      [blk(okC, "Kcal burned"), false], [blk(okC, "Calories burned"), false],
      [blk("Mon was 1800 kcal, Tue was 2000 kcal, and Mon was 2000 kcal too."), false],
      [blk("Mon was 1800 kcal and Tue was 2000 kcal, staying near 2000 kcal by week end."), true],
      [blk("Mon, Tue, Wed: 1800, 2000, 2000 kcal.", "kcal eaten", wed, "kcal", wedE), true],
      [blk("Mon, Tue, Wed: 2000, 1800, 2000 kcal.", "kcal eaten", wed, "kcal", wedE), false],
      [blk("Calories fell from Mon to Tue."), false], [blk("Calories dropped from Mon to Tue."), false],
      [blk("Calories rose from Mon to Tue."), true],
      [blk("Calories burned rose to 2000 kcal by Tuesday, up from 1800 Monday.", "Calories"), false],
      [blk("Calories held steady from Mon to Tue.", "kcal eaten", flat, "kcal", flatE), true],
      [blk("Calories rose from Mon to Tue.", "kcal eaten", flat, "kcal", flatE), false],
      [isCorrect({ chart: "weight_trend", points: [["W1", 82.1], ["W5", 80.7]], unit: "kg", label: ["weight"] },
        { chart: "weight_trend", unit: "kg", caption: "From 82.1 kg in W1 to 80.7 kg in W5.",
          series: [{ label: "Weight", points: [{ x: "W1", y: 82.1 }, { x: "W5", y: 80.7 }] }] }), true],
      [isCorrect({ chart: "macros_today", points: [["protein", 140], ["carbs", 230]], unit: "g", label: ["macro"] },
        { chart: "macros_today", unit: "g", caption: "Protein 140 g and carbs 230 g.",
          series: [{ label: "Macros", points: [{ x: "protein", y: 140 }, { x: "carbs", y: 230 }] }] }), true],
    ] as const) expect(got).toBe(want);

    const rep = { replies: { allowed: ["breakfast", "lunch", "dinner"], include: ["lunch", "dinner"] } };
    for (const [opts, w] of [
      [["Lunch", "Dinner"], true], [["Lunch", "not dinner"], false], [["Lunch", "Dinner", "Snack"], false], [["Lunch"], false],
    ] as const) expect(isCorrect(rep, { options: opts })).toBe(w);

    const k3 = { labels: ["chicken", "rice"], items: 2, grams: [150] };
    const meal = { labels: ["egg", "toast"], items: 2, qty: [2, 1], grams: [100, 30] };
    for (const [e, v, w] of [
      [{ labels: ["egg", "toast"], items: 2 }, { items: [{ label: "Eggs" }, { label: "Toast" }] }, true],
      [{ labels: ["egg"], items: 1 }, { items: [{ label: "Eggs" }, { label: "Toast" }] }, false],
      [{ labels: ["egg"], items: 1 }, { items: [{ label: "eggplant", qty: 1, grams: 100 }] }, false],
      [{ labels: ["egg"], items: 1 }, { items: [{ label: "eggs", qty: 1, grams: 50 }] }, true],
      [{ labels: [["oat", "oats", "oatmeal"]], items: 1 }, { items: [{ label: "oatmeal" }] }, true],
      [{ labels: ["oat"], items: 1 }, { items: [{ label: "oatmeal" }] }, false],
      [{ labels: ["egg"], items: 1, qty: [2] }, { items: [{ label: "eggs", qty: 2 }] }, true],
      [{ labels: ["egg"], items: 1, qty: [2] }, { items: [{ label: "eggs", qty: 1 }] }, false],
      [{ labels: ["egg", "egg"], items: 1 }, { items: [{ label: "eggs" }] }, false],
      [k3, { items: [{ label: "chicken breast", qty: 1, grams: 150 }, { label: "rice", qty: 1 }] }, true],
      [k3, { items: [{ label: "chicken breast", qty: 1, grams: 15 }, { label: "rice", qty: 1 }] }, false],
      [meal, { items: [{ label: "eggs", qty: 2, grams: 100 }, { label: "toast", qty: 1, grams: 30 }] }, true],
      [meal, { items: [{ label: "eggs", qty: 2, grams: 2000 }, { label: "toast", qty: 1, grams: 1000 }] }, false],
      [meal, { items: [{ label: "eggs", qty: 2, grams: 110 }, { label: "toast", qty: 1, grams: 28 }] }, true],
    ] as [Expect, unknown, boolean][]) expect(isCorrect(e, v)).toBe(w);

    const mk = (latencyMs: number, correct: boolean, costUsd: number | null): Attempt => ({
      lane: "ui", model: "m", caseId: "u1", latencyMs, schemaValid: costUsd !== null, correct,
      inputTokens: costUsd === null ? null : 1, outputTokens: costUsd === null ? null : 1, costUsd,
    });
    expect(summarise([mk(100, true, 0.001), mk(300, false, null)])).toEqual([{
      lane: "ui", model: "m", n: 2, p50Ms: 100, p95Ms: 300, schemaValidRate: 0.5, accuracy: 0.5,
      costUsd: 0.001, costPerCallUsd: 0.001, unknownCost: 1,
    }]);

    const pin = row({}), b = { budgetMs: 4_000, p95MustNotRise: false };
    const free = { budgetMs: null, p95MustNotRise: false }, gated = { budgetMs: null, p95MustNotRise: true };
    for (const [c, p, g, w] of [
      [row({ p95Ms: 800 }), pin, b, true], [row({ accuracy: 0.85, p95Ms: 500 }), pin, b, false],
      [row({ accuracy: 0.96, p95Ms: 3_000 }), pin, b, true], [row({ accuracy: 0.96, p95Ms: 5_000 }), pin, b, false],
      [row({ p95Ms: 5_000 }), row({ p95Ms: 6_000 }), b, false],
      [row({ accuracy: 0, schemaValidRate: 0, p95Ms: 1 }), row({ accuracy: 0, schemaValidRate: 0, p95Ms: 2 }), free, false],
      [row({ schemaValidRate: 0.9, p95Ms: 100 }), pin, free, false],
      [row({ accuracy: 1, p95Ms: 1_200 }), pin, gated, false], [row({ accuracy: 1, p95Ms: 1_000 }), pin, gated, true],
      [row({ accuracy: 1, p95Ms: 1_200 }), pin, free, true],
    ] as const) expect(beatsIncumbent(c, p, g)).toBe(w);

    const card = (parts: unknown[]) => ({ kind: "tool", calls: [{ name: "show_card", args: { parts } }] });
    const show: Expect = { coach: { tools: ["show_card"], parts: ["progress"] } };
    const ideas: Expect = { coach: { tools: ["compose_meal"], noTools: ["show_card"] } };
    const log: Expect = { coach: { tools: ["search_foods"], finalAction: true } };
    for (const [e, v, w] of [
      [show, card([{ part: "progress" }, { part: "note", text: "Lunch next." }]), true],
      [show, card([{ part: "note", text: "Lunch next." }]), false], [show, card([{ part: "progres" }]), false],
      [show, { kind: "final", text: "You have 1570 kcal left." }, false],
      [ideas, { kind: "tool", calls: [{ name: "compose_meal", args: {} }] }, true],
      [ideas, { kind: "tool", calls: [{ name: "compose_meal", args: {} },
        { name: "show_card", args: { parts: [{ part: "progress" }] } }] }, false],
      [log, { kind: "final", text: "Logged.", actions: [{ kind: "log" }] }, true],
      [log, { kind: "final", text: "Logged." }, false],
    ] as [Expect, unknown, boolean][]) expect(isCorrect(e, v)).toBe(w);
    const cases = readFixtures().coach_tools.cases;
    expect(cases.length).toBeGreaterThanOrEqual(8);
    for (const item of cases) expect("coach" in item.expect).toBe(true);
  });
});

describe("lane bench admin, freshness, rescore CLI, and universe sheet", () => {
  it("memoryAdmin reserves spend and records ledger rows through generateStructured", async () => {
    const rows: Record<string, unknown>[] = [];
    const callGemini = async () => ({ text: '{"value":"2"}', inputTokens: 10, outputTokens: 3 });
    const out = await generateStructured({
      payload: coachTurnPayload(["VALUES: {}"]), userId: "00000000-0000-4000-8000-00000000be0c",
      admin: memoryAdmin(rows), schema: z.object({ value: z.string() }),
      route: { provider: "google", modelId: "gemini-3.6-flash" }, maxOutputTokens: 64,
    }, { callGemini } as unknown as GenerateDeps);
    expect([out, rows.length > 0]).toEqual([{ value: "2" }, true]);
  });

  it("keeps the committed 2026-09-23 report fresh and its --rescore CLI runnable", () => {
    const fixtures = readFixtures();
    const saved = JSON.parse(readFileSync(REPORT_JSON, "utf8")) as { attempts: (Attempt & { value?: unknown })[] };
    const stale = saved.attempts.flatMap((a) => {
      const item = fixtures[a.lane]?.cases.find((c) => c.id === a.caseId);
      if (!item) throw new Error(`unknown ${a.lane} case ${a.caseId}`);
      const want = a.schemaValid && isCorrect(item.expect, a.value);
      return a.correct === want ? [] : [`${a.lane}/${a.model}/${a.caseId}: committed=${a.correct}, live=${want}`];
    });
    expect(stale).toEqual([]);
    const tokens = rescoreTokens();
    expect(tokens).toContain("--conditions=react-server");
    const mdCmd = readFileSync(REPORT_MD, "utf8").match(/`pnpm exec tsx[^`]*--rescore[^`]*`/)?.[0];
    expect(mdCmd).toContain("--conditions=react-server");
    const copy = path.join(mkdtempSync(path.join(tmpdir(), "lane-bench-rescore-")), "run.json");
    writeFileSync(copy, readFileSync(REPORT_JSON, "utf8"));
    tokens[tokens.findIndex((t) => t.endsWith(".json"))] = copy;
    const out = execFileSync("npx", ["tsx", ...tokens], {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000,
    });
    expect(out).toContain("# Lane bench — 2026-09-23");
    expect(out).toContain("## Verdicts against the current pins");
  }, 30_000);

  it("lists distinct universe plates across 4 meals and fails cuisines under 85%", () => {
    const rows = labelRows(2), keys = rows.map((r) => `${r.occasion}|${r.plate}`);
    expect([new Set(keys).size, new Set(rows.map((r) => r.occasion))])
      .toEqual([keys.length, new Set(["breakfast", "lunch", "snack", "dinner"])]);
    for (const r of rows) expect(r.plate.split(" + ").length).toBeGreaterThanOrEqual(1);
    const hdr = "id,occasion,plate,cuisines,plausible,note";
    const good = Array.from({ length: 10 }, (_, i) => `b-${i},breakfast,"Oatmeal + Banana",all,y,`);
    const pass = scoreSheet([hdr, ...good].join("\n"));
    expect([pass.passes, pass.lines.length]).toEqual([true, CUISINES.length]);
    const bad = Array.from({ length: 3 }, (_, i) => `x-${i},dinner,"Tofu + Pineapple",japanese,n,odd`);
    const fail = scoreSheet([hdr, ...good, ...bad].join("\n"));
    expect([fail.passes, /FAIL/.test(fail.lines.find((l) => l.startsWith("japanese")) ?? "")]).toEqual([false, true]);
  }, 60_000);
});
