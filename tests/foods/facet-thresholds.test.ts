import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { facetState } from "@/lib/foods/facet-questions";
import { FACETS } from "@/lib/foods/facets";
import {
  FACET_THRESHOLD_DATE, FACET_THRESHOLD_MODEL, FACET_THRESHOLD_RUBRIC_VERSION, FACET_THRESHOLDS,
  NOT_HUMAN_FOOD_THRESHOLDS, PORTION_LEVEL_THRESHOLDS, type ProbabilityBand,
} from "@/lib/foods/facet-thresholds";
import { readCache, score } from "@/scripts/eval/jev-facets/cache";
import { batchesFor, makePayload, productionState } from "@/scripts/eval/jev-facets/payload";
import { reportSource } from "@/scripts/eval/jev-facets/report";
import { deriveThresholds, frozenThresholds, observations, tsSource } from "@/scripts/eval/jev-facets/scoring";
import {
  CACHE_PATH, DEV_PATH, GENERATED_HEADER, HOLDOUT_PATH, PORTION_LEVELS, REPORT_PATH, THRESHOLDS_PATH,
  evaluatedCases, type EvalCase, type JudgmentsCache,
} from "@/scripts/eval/jev-facets/types";

const ROOT = resolve(import.meta.dirname, "../..");
const SLOTS = ["breakfast", "lunch", "dinner", "snack", "coffee", "pre-training-carbs", "post-training-refuel",
  "meal-1", "meal-2", "meal-3", "hot-chocolate"] as const;
const TAGS = ["generic", "branded", "custom", "raw", "cooked", "composed", "culturally-diverse", "pet-food",
  "supplement", "packaging", "needs-cooking", "collision", "trace-wording", "ingredient-tag-conflict",
  "vegan-ambiguity", "uncertified-halal", "uncertified-kosher", "prompt-injection"] as const;
const FLOOR20 = new Set(["generic", "branded", "custom", "raw", "cooked", "composed"]);
const load = (p: string): EvalCase[] => JSON.parse(readFileSync(p, "utf8")) as EvalCase[];
const bandOk = (b: ProbabilityBand) => {
  expect(Number.isFinite(b.absent) && Number.isFinite(b.present)).toBe(true);
  expect(b.absent).toBeGreaterThanOrEqual(0); expect(b.present).toBeLessThanOrEqual(1); expect(b.absent).toBeLessThan(b.present);
};
const walk = (v: unknown): [string, unknown][] =>
  !v || typeof v !== "object" ? [] : Object.entries(v).flatMap(([k, c]) => [[k, c] as [string, unknown], ...walk(c)]);
const cleanPayload = (state: unknown, input: string, item: EvalCase) => {
  const entries = walk(state); expect(entries.map(([k]) => k).filter((k) => /label|expected|level/i.test(k))).toEqual([]);
  const vals = new Set(entries.map(([, v]) => v).filter((v): v is string => typeof v === "string"));
  const canaries = Object.values(item.privacyCanary ?? {});
  for (const v of [...(item.labels.portionLevel ? [item.labels.portionLevel] : []), ...canaries,
    ...Object.values(item.operationalCase ?? {}).filter((x): x is string => typeof x === "string")]) {
    expect(vals.has(v), `${item.id} leaked ${v}`).toBe(false);
  }
  for (const v of canaries) expect(input, `${item.id} leaked ${v}`).not.toContain(v);
};

describe("frozen Jev facet thresholds", () => {
  it("covers rubric-v1 bands, clean payloads, split isolation, floors, collisions, and operational cases", async () => {
    expect(readFileSync(THRESHOLDS_PATH, "utf8").startsWith(GENERATED_HEADER)).toBe(true);
    expect([FACET_THRESHOLD_RUBRIC_VERSION, FACET_THRESHOLD_MODEL, FACET_THRESHOLD_DATE])
      .toEqual([1, "jev-1.13.0", "2026-09-20"]);
    expect(Object.keys(FACET_THRESHOLDS)).toEqual(FACETS);
    for (const t of Object.values(FACET_THRESHOLDS)) { bandOk(t.mark); bandOk(t.exclude); }
    bandOk(NOT_HUMAN_FOOD_THRESHOLDS.mark); bandOk(NOT_HUMAN_FOOD_THRESHOLDS.exclude);
    expect(Object.keys(PORTION_LEVEL_THRESHOLDS)).toEqual(PORTION_LEVELS);
    for (const t of Object.values(PORTION_LEVEL_THRESHOLDS)) { bandOk(t.warn); bandOk(t.exclude); }
    const [dev, holdout] = [load(DEV_PATH), load(HOLDOUT_PATH)]; const allRaw = [...dev, ...holdout];
    const all = evaluatedCases(allRaw);
    for (const item of all) {
      const fp = makePayload([item], "facets");
      expect(fp.state.cases[item.id]).toEqual(facetState(item.food)); cleanPayload(fp.state.cases[item.id], fp.input, item);
      if (item.portion) {
        const pp = makePayload([item], "portion");
        expect(pp.state.cases[item.id]).toEqual({ ...facetState(item.food), amount: item.portion.amount,
          serving: `${item.portion.unit} ${item.portion.context}` });
        expect(pp.state.cases[item.id]).toEqual(productionState(item, "portion"));
        cleanPayload(pp.state.cases[item.id], pp.input, item);
      }
    }
    const [db, hb] = await Promise.all([batchesFor(dev, "dev"), batchesFor(holdout, "holdout")]);
    expect(db.every((b) => b.split === "dev") && hb.every((b) => b.split === "holdout")).toBe(true);
    const opIds = new Set(allRaw.filter((i) => i.operationalCase).map((i) => i.id));
    expect([...db, ...hb].flatMap((b) => b.cases).every((i) => !opIds.has(i.id))).toBe(true);
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
    for (const f of FACETS) {
      expect(all.filter((i) => i.labels.present.includes(f)).length, `${f} +`).toBeGreaterThanOrEqual(20);
      expect(all.filter((i) => i.labels.confusableAbsent?.includes(f)).length, `${f} -`).toBeGreaterThanOrEqual(20);
    }
    for (const i of all) expect(i.labels.confusableAbsent?.some((f) => i.labels.present.includes(f)) ?? false).toBe(false);
    for (const s of SLOTS) expect(all.filter((i) => i.labels.slots.includes(s)).length, s).toBeGreaterThanOrEqual(20);
    for (const p of PORTION_LEVELS) expect(all.filter((i) => i.labels.portionLevel === p).length, p).toBeGreaterThanOrEqual(20);
    for (const tag of TAGS) expect(all.filter((i) => i.tags.includes(tag)).length, tag).toBeGreaterThanOrEqual(FLOOR20.has(tag) ? 20 : 1);
    for (const [ids, names] of [[["collision-01", "collision-02"], ["Chicken breast", "Chicken nuggets"]],
      [["shadow-collision-01-5", "shadow-collision-02-2"], ["Fresh milk", "Fresh milk"]],
      [["collision-05", "collision-06"], ["Daily Bread", "Daily Bread"]],
      [["collision-07", "collision-08"], ["Peak Bar chocolate peanut", "Peak Bar chocolate almond"]],
      [["collision-09", "collision-10"], ["Sunshine bowl", "Sunshine bowl"]],
      [["collision-11", "collision-12"], ["Family loaf", "Family loaf"]]]) {
      expect(ids.map((id) => allRaw.find((i) => i.id === id)?.food.name)).toEqual(names);
    }
    expect(new Set(allRaw.filter((i) => ["collision-09", "collision-10"].includes(i.id))
      .map((i) => i.collisionContext?.customOwner)).size).toBe(2);
    expect(allRaw.filter((i) => ["collision-11", "collision-12"].includes(i.id))
      .map((i) => i.collisionContext?.revision).sort()).toEqual([1, 2]);
    expect(allRaw.flatMap((i) => i.operationalCase ? [i.operationalCase.scenario] : []).sort()).toEqual([
      "cache_miss", "cache_write_failure", "cap_exhaustion", "fourth_call_skipped",
      "malformed_response", "provider_null", "stale_hash",
    ]);
  });

  it("derives DEV-only thresholds, scores tri-state facets, enforces report gate, rejects bad keys, runs --report", () => {
    const cases = { dev: load(DEV_PATH), holdout: load(HOLDOUT_PATH) };
    const cache = readCache([...cases.dev, ...cases.holdout]);
    const obs = observations(cases, cache, FACETS); const base = deriveThresholds(obs);
    expect(tsSource(FACETS, base, cache.model)).toBe(readFileSync(THRESHOLDS_PATH, "utf8"));
    const devOnly = Object.fromEntries(Object.entries(obs).map(([k, rs]) => [k, rs.filter((r) => r.split === "dev")]));
    const flipped = Object.fromEntries(Object.entries(obs).map(([k, rs]) =>
      [k, rs.map((r) => r.split === "dev" ? { ...r, p: r.truth ? 0 : 1 } : r)]));
    expect(deriveThresholds(devOnly)).toEqual(base); expect(deriveThresholds(flipped)).not.toEqual(base);
    const item: EvalCase = {
      id: "tri-state", food: { name: "Tofu stir-fry" }, tags: [],
      labels: { present: ["human_food"], confusableAbsent: ["meat"], slots: [], notHumanFood: false, portionLevel: null },
      reason: "The tofu dish is human food but contains no land-animal meat.",
    };
    const scores = { ...Object.fromEntries(FACETS.map((f) => [f, 0.5])), not_human_food: 0.1 };
    const tri = observations({ dev: [item], holdout: [] },
      { version: 1, rubricVersion: 1, model: "test", cases: { [item.id]: { hashes: {}, scores } } } as JudgmentsCache, FACETS);
    expect(Object.keys(tri).sort()).toEqual(["human_food", "meat", "not_human_food"]);
    expect(tri.human_food).toMatchObject([{ truth: true }]); expect(tri.meat).toMatchObject([{ truth: false }]);
    const rows = [{ id: "positive", split: "holdout" as const, truth: true, p: 0.9 },
      ...[1, 2, 3, 4].map((i) => ({ id: `negative-${i}`, split: "holdout" as const, truth: false, p: 0.1 }))];
    const band = { absent: 0.2, present: 0.8 };
    const report = reportSource({ human_food: rows }, { human_food: { mark: band, exclude: band } }, "test",
      { inputTokens: 0, outputTokens: 0, requests: 0 }, { dev: 0, holdout: 5, operational: 0, privacy: 0 });
    expect(report.markdown).toContain("| human_food | 1 | 4 | below 5 |"); expect(report.passing).toBe(false);
    const bad = { cases: { sample: { hashes: {}, scores: { portion_level: [0.1] } } } } as unknown as JudgmentsCache;
    expect(() => score(bad, "sample", "portion_level", 4)).toThrow("Missing score level 4");
    const paths = [CACHE_PATH, THRESHOLDS_PATH, REPORT_PATH];
    const before = paths.map((p) => ({ bytes: readFileSync(p), mtime: statSync(p).mtimeMs }));
    const child = spawnSync("pnpm", ["exec", "tsx", "scripts/eval/jev-facets.ts", "--report"], {
      cwd: ROOT, encoding: "utf8", env: { ...process.env, TYPESAFE_API_KEY: "" },
    });
    expect(child.status, child.stderr).toBe(0);
    const pair = frozenThresholds().human_food.exclude;
    expect(child.stdout).toContain(`| human_food | exclude | ${pair.absent.toFixed(3)} / ${pair.present.toFixed(3)} |`);
    for (const [i, p] of paths.entries()) {
      expect(readFileSync(p)).toEqual(before[i].bytes); expect(statSync(p).mtimeMs).toBe(before[i].mtime);
    }
  }, 20_000);
});
