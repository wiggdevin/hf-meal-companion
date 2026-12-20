import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inventoryCases, readSet, renderReport, scoreMethod } from "@/scripts/ai-eval";
import { validateCaptureLiveTarget } from "@/scripts/eval/capture-live-target";
import { createEvalManifest, routeFromCoachResponse, unknownManifest } from "@/scripts/eval/capture-manifest";
import { identityTier, scoreCases, type CaptureCase } from "@/scripts/eval/capture-score";
import { renderReportMarkdown } from "@/scripts/eval/coach-streak-report";
import type { StreakRunConfig, StreakState } from "@/scripts/eval/coach-streak-state";

const g = (label: string, grams = 100, ids?: string[]) =>
  ({ label, grams, quantitySource: "weighed" as const, ...(ids ? { ids } : {}) });
const p = (label: string, grams = 100, autoResolved = false, ids?: string[]) =>
  ({ label, grams, autoResolved, alternatives: [], ...(ids ? { ids } : {}) });
const sc = (expected: CaptureCase["expected"], predictions: CaptureCase["predictions"]) =>
  scoreCases("text", [{ method: "text", status: "scored", expected, predictions }]);
const mr = (label: string, grams: number, exp: string, expG: number, autoResolved: boolean, inTop3: boolean) =>
  ({ expected: { label: exp, grams: expG, quantitySource: "weighed" as const }, got: { label, grams }, autoResolved, inTop3 });
const withDir = <T>(prefix: string, fn: (dir: string) => T): T => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
const writeJsonl = (path: string, lines: unknown[]) => writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n"));
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const runEval = (args: string[], env: NodeJS.ProcessEnv, timeout = 15_000) => spawnSync(
  process.execPath, [...args], { cwd: process.cwd(), encoding: "utf8", env, timeout });

describe("capture case scoring and identityTier", () => {
  it("handles reordering, augmenting matches, duplicates, extra auto-resolves, top-3, and strict quantities", () => {
    expect(sc([g("egg"), g("rice")], [p("rice"), p("eggs")]))
      .toMatchObject({ itemAccuracy: 1, correct: 2, labelOnlyMatches: 2, quantityN: 2 });
    expect(sc([g("milk", 100, ["fdc:1", "fdc:2"]), g("milk", 100, ["fdc:1"])],
      [p("milk", 100, false, ["fdc:1"]), p("milk", 100, false, ["fdc:2"])]))
      .toMatchObject({ correct: 2, canonicalMatches: 2 });
    expect(sc([g("egg"), g("egg")], [p("egg")])).toMatchObject({ correct: 1, missing: 1, failed: 1, itemAccuracy: 0.5 });
    expect(sc([g("egg", 100, ["fdc:egg"])], [p("egg", 100, true, ["fdc:egg"]), p("rice", 100, true, ["fdc:rice"])]))
      .toMatchObject({ extra: 1, extraPerCase: 1, autoResolved: 2, autoResolvePrecision: 0.5, autoResolveCoverage: 2 });
    expect(sc([g("milk")], [p("coconut milk", 100, true)]))
      .toMatchObject({ top3Containment: null, gramMae: null, misidentified: 1, missing: 0, taskFailureCases: 1 });
    expect(sc([g("milk", 100, ["fdc:1"])], [{ ...p("coconut milk"),
      alternatives: [{ label: "milk", grams: null, ids: ["fdc:2"] }, { label: "dairy", grams: null, ids: ["fdc:1"] }] }]))
      .toMatchObject({ itemAccuracy: 0, top3Containment: 1 });
    expect(sc([g("milk", 100, ["fdc:1", "fdc:2"]), g("skim milk")],
      [p("skim milk", 100, false, ["fdc:1"]), p("whole milk", 100, false, ["fdc:2"])]))
      .toMatchObject({ correct: 2, canonicalMatches: 1, labelOnlyMatches: 1 });
    expect(sc([g("egg", 100), { label: "rice", grams: 150 }, g("pasta", 100)], [p("egg", 120), p("rice", 900), p("fish", 100)]))
      .toMatchObject({ quantityN: 1, gramMae: 20, quantityMedianAbs: 20, quantityP90Percent: 20, quantityUnscored: 2 });
    expect(scoreCases("text", [{ method: "text", status: "provider_failure", expected: [g("egg"), g("rice")], predictions: [] }]))
      .toMatchObject({ cases: { providerFailure: 1, scored: 1 }, n: 2, missing: 2, gramMae: null });
    expect(scoreCases("photo", [
      { method: "photo", status: "media_missing", expected: [g("egg")], predictions: [], mediaPresent: false },
      { method: "photo", status: "unlabelled", expected: [], predictions: [p("rice")], mediaPresent: true },
      { method: "photo", status: "not_run", expected: [g("rice")], predictions: [], mediaPresent: true },
    ])).toMatchObject({ cases: { total: 3, labelled: 2, unlabelled: 1, mediaPresent: 2, mediaMissing: 1, notRun: 1,
      providerFailure: 0, serviceUnavailable: 0, scored: 0 }, goldItems: 2, n: 0, itemAccuracy: null, gramMae: null });
    expect(sc([g("milk")], [p("milk", 100, true, ["fdc:coconut-milk"])]))
      .toMatchObject({ itemAccuracy: 1, autoResolvePrecision: null, autoResolveCoverage: null,
        top3Containment: null, top3N: 0, canonicalIncomplete: 1 });
    expect(sc([g("egg", 100, ["fdc:egg"]), g("rice")], [p("egg", 100, true, ["fdc:egg"]), p("rice", 100, true, ["fdc:rice"])]))
      .toMatchObject({ autoResolved: 2, autoResolvePrecision: null });
  });
  it("handles duplicate independence, ambiguity, provenance, reference portions, and identityTier", () => {
    const exp = [g("egg", 100, ["fdc:egg"])];
    const first = sc(exp, [p("egg", 100, false, ["fdc:egg"]), p("egg", 100, true, ["fdc:egg"])]);
    expect(first).toEqual(sc(exp, [p("egg", 100, true, ["fdc:egg"]), p("egg", 100, false, ["fdc:egg"])]));
    expect(first).toMatchObject({ autoResolvePrecision: 1, quantityN: 0 });
    expect(sc(exp, [p("egg", 100, true, ["fdc:egg"]), p("egg", 200, true, ["fdc:egg"])]))
      .toMatchObject({ autoResolvePrecision: 0.5, quantityN: 0 });
    expect(sc([g("egg", 100)], [p("egg", 90), p("egg", 200)]))
      .toMatchObject({ correct: 1, extra: 1, quantityN: 0, gramMae: null, quantityAmbiguous: 1 });
    const measured = g("egg"); const guessed = { label: "egg", grams: 100 };
    expect(sc([measured, guessed], [p("egg")])).toEqual(sc([guessed, measured], [p("egg")]));
    expect(sc([measured, guessed], [p("egg")]).quantityN).toBe(0);
    expect(sc([g("egg", 100, ["fdc:1"]), g("egg", 200, ["fdc:2"])],
      [p("egg", 210, false, ["fdc:2"]), p("egg", 110, false, ["fdc:1"])])).toMatchObject({ quantityN: 2, gramMae: 10 });
    expect(sc([{ label: "egg", grams: 100, quantitySource: "reference_portion" }], [p("egg")]))
      .toMatchObject({ quantityN: 0, gramMae: null });
    for (const [a, b, res] of [
      ["chicken apple sausage", "apple", null], ["butter", "peanut butter", null], ["coconut", "coconut milk", null],
      ["rice", "rice milk", null], ["rice", "rice pudding", null], ["tomatoes", "tomato", "label-only"],
      ["berries", "berry", "label-only"], ["eggs", "egg", "label-only"], ["potatoes", "potato", "label-only"],
    ] as const) expect(identityTier(g(a), p(b))).toBe(res);
    expect(identityTier({ label: "rice", grams: null, aliases: ["white rice, cooked"] }, p("white rice cooked"))).toBe("label-only");
    expect(identityTier({ label: "rice", grams: null }, p("white rice cooked"))).toBeNull();
  });
});

describe("scoreMethod, renderReport, inventory, CLI, provenance, and public gold", () => {
  const BASE_ENV = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test",
    SUPABASE_TEST_URL: "http://127.0.0.1:56321", SUPABASE_TEST_ANON_KEY: "fake-anon",
    SUPABASE_TEST_SERVICE_ROLE_KEY: "fake-admin", SEARCH_EVAL_EMAIL: "capture@meal-companion.test",
    SEARCH_EVAL_PASSWORD: "synthetic-only" };
  it("scores method results, guards invalid basis/grams, and renders reports", () => {
    const sm = (cases: Parameters<typeof scoreMethod>[1]) => scoreMethod("text", cases);
    expect(sm([mr("egg", 100, "egg", 90, false, true), mr("rice", 150, "pasta", 150, false, false)]))
      .toMatchObject({ n: 2, itemAccuracy: 0.5, gramMae: 10, top3Containment: null });
    expect(sm([mr("egg", 100, "egg", 100, false, true)])).toMatchObject({ autoResolved: 0, autoResolvePrecision: null });
    expect(sm([mr("egg", 100, "egg", 100, true, true), mr("rice", 100, "pasta", 100, true, false),
      mr("oat", 100, "oat", 100, false, true)])).toMatchObject({ autoResolved: 2, autoResolvePrecision: null });
    expect(sm([mr("egg", 100, "egg", 100, false, true),
      { expected: { label: "rice", grams: 100 }, got: null, autoResolved: false, inTop3: false }]))
      .toMatchObject({ n: 2, failed: 1, itemAccuracy: 0.5, top3Containment: null, gramMae: 0 });
    expect(sm([mr("rice", 100, "pasta", 100, true, false)])).toMatchObject({ gramMae: null, failed: 1 });
    expect(scoreMethod("photo", [])).toMatchObject({ itemAccuracy: null, gramMae: null, top3Containment: null });
    expect(sm([{ expected: { label: "milk", grams: 100, ids: ["fdc:1"] },
      got: { label: "milk", grams: 100, ids: ["fdc:2"] }, autoResolved: true, inTop3: false }]))
      .toMatchObject({ itemAccuracy: 0, autoResolvePrecision: null });
    expect(sm([mr("coconut milk", 100, "milk", 100, true, true)]).top3Containment).toBeNull();
    for (const [actual, exp] of [["coconut milk", "milk"], ["sweet potato", "potato"], ["ricecake", "rice"],
      ["rice cake", "rice"], ["almond milk", "milk"], ["oat milk", "milk"]]) {
      expect(sm([mr(actual, 100, exp, 100, false, false)]).itemAccuracy).toBe(0);
    }
    for (const [qs, grams] of [[undefined, 100], ["unknown", 100], ["reference_portion", 100],
      ["weighed", Number.NaN], ["weighed", Number.POSITIVE_INFINITY], ["weighed", 0], ["weighed", -1]] as const) {
      expect(sm([{ expected: { label: "egg", grams, quantitySource: qs },
        got: { label: "egg", grams: 100 }, autoResolved: false, inTop3: false }]).gramMae).toBeNull();
    }
    const md = renderReport([sm([mr("egg", 100, "egg", 100, false, true)])], "2026-09-20");
    expect(md).toContain("0 auto-resolved of 1"); expect(md).toContain("top-3 containment");
    expect(md).not.toMatch(/auto-resolve precision\s*\|\s*100/);
    const photoMd = renderReport([scoreCases("photo", [{ method: "photo", status: "media_missing",
      expected: [], predictions: [], mediaPresent: false }])], "2026-11-14");
    for (const s of ["| photo | 1 | 0 | 1 | 0 | 1 | 0 | 0 | 0 |", "not measured", "route unknown",
      "Commit SHA", "Prompt hash", "Schema hash", "Catalog snapshot"]) expect(photoMd).toContain(s);
  });
  it("validates targets, set files, and runs offline dry-run CLI", () => {
    for (const url of ["http://127.0.0.1:56321", "http://localhost:56321", "https://abcdefghijklmnopqrst.supabase.co"]) {
      expect(() => validateCaptureLiveTarget({ ...BASE_ENV, SUPABASE_TEST_URL: url })).not.toThrow();
    }
    withDir("capture-eval-", (dir) => {
      const corpus = join(dir, "capture.jsonl"); const out = join(dir, "report.md");
      writeJsonl(corpus, [
        { method: "text", slot: "meal-1", localDate: "2026-11-14", text: "egg", expect: [{ label: "egg", grams: 100 }] },
        { method: "photo", slot: "meal-1", localDate: "2026-11-14", media: join(dir, "missing.jpg"), expect: [] },
      ]);
      const exec = runEval(["--import", "tsx", "scripts/ai-eval.ts", "--dry-run", "--set", corpus, "--out", out],
        { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test" });
      expect(exec.status, exec.stderr).toBe(0);
      const md = readFileSync(out, "utf8");
      for (const s of ["offline inventory", "| text |", "| photo |", "| voice |", "| label |",
        "| photo | 1 | 0 | 1 | 0 | 1 | 0 | 0 | 0 |"]) expect(md).toContain(s);
      const manifest = JSON.parse(readFileSync(`${out}.json`, "utf8"));
      expect(manifest.execution).toBe("offline_inventory");
      expect(manifest.dataset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(manifest.cases.map((c: { status: string }) => c.status)).toEqual(["not_run", "media_missing"]);
      writeJsonl(corpus, [{ method: "text", slot: "meal-1", localDate: "2026-11-14",
        text: "100 g egg", media: "unrelated-private-file.png", expect: [] }]);
      expect(() => readSet(corpus)).toThrow();
      writeJsonl(corpus, [{ method: "text", text: "egg" }, { method: "photo", media: "missing.png" }]
        .map((i) => ({ ...i, slot: "meal-1", localDate: "2026-11-14", expect: [] })));
      const parsed = readSet(corpus);
      expect(inventoryCases(parsed)[1].id).toBe(inventoryCases(parsed.filter((l) => l.method === "photo"))[0].id);
      for (const id of ["", "same"]) {
        const line = { id, method: "text", slot: "meal-1", localDate: "2026-11-14", text: "egg", expect: [] };
        writeJsonl(corpus, [line, line]); expect(() => readSet(corpus)).toThrow();
      }
    });
  });
  it.each([
    ["ambient primary credentials", { SUPABASE_URL: "https://primary.invalid", SUPABASE_SERVICE_ROLE_KEY: "fake-primary" },
      /primary|mixed|ambient/i],
    ["production project in TEST variable", { SUPABASE_TEST_URL: "https://fivatgdpuenszxxnijpc.supabase.co" }, /production/i],
    ["arbitrary remote URL", { SUPABASE_TEST_URL: "https://unrelated.invalid" }, /origin|supabase|loopback/i],
    ["remote insecure URL", { SUPABASE_TEST_URL: "http://abcdefghijklmnopqrst.supabase.co" }, /origin|https|loopback/i],
    ["non-synthetic account", { SEARCH_EVAL_EMAIL: "person@example.com" }, /synthetic|\.test|test account/i],
  ])("refuses %s before any authentication fetch", (_title, overrides, reason) => {
    withDir("capture-target-", (dir) => {
      const path = join(dir, "cases.jsonl"); const marker = join(dir, "fetch-attempted"); const blocker = join(dir, "block-fetch.mjs");
      writeJsonl(path, [{ method: "text", slot: "meal-1", localDate: "2026-11-14", text: "100 g egg",
        expect: [{ label: "egg", grams: 100, quantitySource: "stated_mass" }] }]);
      writeFileSync(blocker, `import {writeFileSync} from 'node:fs'; globalThis.fetch=async()=>{`
        + `writeFileSync(${JSON.stringify(marker)},'blocked');throw new Error('fetch forbidden');};`);
      const exec = runEval(["--import", blocker, "--import", "tsx", "scripts/ai-eval.ts", "--set", path],
        { ...BASE_ENV, ...overrides } as NodeJS.ProcessEnv, 10_000);
      expect(existsSync(marker), exec.stderr).toBe(false);
      expect(exec.status).toBe(1); expect(exec.stderr).toMatch(reason);
    });
  });
  it("keeps historical provenance unknown, fingerprints sources, and verifies public gold integrity", () => {
    const state: StreakState = { version: 1, seed: "seed", branch: "test", startedAt: "old", updatedAt: "old",
      status: "success", streak: 1, totalTurns: 0, turns: [], failures: [] };
    const config: StreakRunConfig = { category: null, branch: "test", streakTarget: 1, turnLimit: 1,
      statePath: "missing", reportPath: "missing", turnDir: "missing", title: "Historical" };
    const report = renderReportMarkdown(state, config, []);
    for (const s of ["Commit SHA: unknown", "Prompt hash: unknown", "Schema hash: unknown",
      "Catalog snapshot: unknown", "route unknown", "Configured lanes: unknown"]) expect(report).toContain(s);
    expect([unknownManifest().configuredLanes, unknownManifest().configuredOpenRouterPins]).toEqual([null, null]);
    const r = (id: string, m: { provider: string; modelId: string; fellBackBecause?: string }, cur?: boolean) =>
      routeFromCoachResponse(id, { model: m }, cur);
    expect([r("old", { provider: "openrouter", modelId: "observed-model" }),
      r("current", { provider: "openrouter", modelId: "observed-model" }, true).fallbackUsed,
      r("fallback", { provider: "gemini", modelId: "observed-model", fellBackBecause: "capacity" }).fallbackUsed,
      r("fast", { provider: "gemini", modelId: "" }).source])
      .toEqual([{ caseId: "old", provider: "openrouter", model: "observed-model", fallbackUsed: null, source: "response" },
        false, true, "unknown"]);
    const aux = routeFromCoachResponse("photo-attachment", { model: { provider: "gemini", modelId: "" },
      provenance: { ai: true, source: "model", purpose: "photoToItems" }, timings: { model: 0, ground: 0, attach: 900 } });
    expect([aux.source, aux.provider]).toEqual(["unknown", null]);
    const capM = createEvalManifest({ kind: "capture", execution: "offline_inventory", datasetPath: "scripts/eval/phase-4-capture.jsonl" });
    expect(capM.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(capM.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(capM.schemaHash).toMatch(/^[0-9a-f]{64}$/);
    expect([capM.sourceFiles.prompt, capM.catalogSnapshot, capM.routes]).toEqual([["lib/ai/prompts.ts"], "unknown", []]);
    expect(capM.sourceFiles.schema).toContain("lib/ai/schemas.ts");
    const coachM = createEvalManifest({ kind: "coach", execution: "live", datasetPath: "scripts/eval/coach-corpus.json" });
    expect(coachM.sourceFiles.prompt).toContain("lib/coach/actions/log-meal.ts");
    expect(coachM.sourceFiles.schema).toContain("lib/coach/actions/wire-fields.ts");
    const root = "scripts/eval/public-capture/";
    const labels = JSON.parse(readFileSync(`${root}label-gold.json`, "utf8")) as {
      id: string; name: string; servingGrams: number; printed: Record<string, string | number>; per100g: Record<string, number>; }[];
    const cases = readFileSync(`${root}cases.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    for (const [id, name] of [["label-40g", "Synthetic Oat Squares"], ["label-50g", "Synthetic Rice Apple Mix"]]) {
      expect(labels.find((r) => r.id === id)!.name).toBe(name);
      const c = cases.find((r) => r.media === `${root}${id}.png`)!;
      expect([c.expect[0].label, c.expectedLabel.name]).toEqual([name, name]);
    }
    const fields = { Calories: "energy_kcal", "Total Fat": "fat_total", "Total Carbohydrate": "carbohydrate", Protein: "protein" };
    for (const label of labels) {
      expect(label.servingGrams).toBeGreaterThan(0);
      for (const [pr, code] of Object.entries(fields)) {
        expect(label.per100g[code]).toBeCloseTo(Number.parseFloat(String(label.printed[pr])) * 100 / label.servingGrams);
      }
      expect(Object.keys(label.per100g).sort()).toEqual(Object.values(fields).sort());
    }
    const manifest = JSON.parse(readFileSync(`${root}manifest.json`, "utf8"));
    expect([sha256(`${root}cases.jsonl`), sha256(`${root}label-gold.json`)])
      .toEqual([manifest.corpusSha256, manifest.labelGoldSha256]);
    for (const img of manifest.cases) expect(sha256(`${root}${img.id}.png`)).toBe(img.sha256);
    for (const img of manifest.authoredAssets) expect(sha256(img.path)).toBe(img.sha256);
  });
});
