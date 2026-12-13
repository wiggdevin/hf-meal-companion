/**
 * JADOS Lane C (plan §03 "Failed or stale reads admit nothing"): stale rule or evidence versions
 * generate nothing, on the phone side.
 *
 * The server side (candidateFoods: 409 `rules_changed` when the token moves mid-read, 503
 * `admission_unavailable` on a failed read) is already guarded by tests/server/candidate-foods.test.ts
 * with a fake database; this file does not repeat it.
 */
import { describe, expect, it } from "vitest";
import type { Food } from "@/lib/foods";
import { currentEligibleView, foodRulesKey, mealEvidenceOf, openWorldOf, type VerifiedEligibleSet } from "@/lib/foods/rule-marks";
import { freshness, parseRulesToken } from "@/lib/foods/world/freshness";
import { planDay } from "@/lib/meals/day";
import { SNAPSHOT_MAX_AGE_MS } from "@/lib/meals/snapshot";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { closedEligible, FIXED_COMPUTED_AT, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";

const control = COHORTS.find((row) => row.id === "open-control")!;
const T = (rulesVersion: number, evidenceVersion: number) => ({ rulesVersion, evidenceVersion });

describe("the admission token", () => {
  it.each([
    ["offline: the current token could not be read", T(7, 3), null, { fresh: false, reason: "offline" }],
    ["unstamped: the admission carries no token", null, T(7, 3), { fresh: false, reason: "unstamped" }],
    ["stale: the rules moved", T(7, 3), T(8, 3), { fresh: false, reason: "stale" }],
    ["stale: the evidence moved", T(7, 3), T(7, 4), { fresh: false, reason: "stale" }],
    ["stale: an older current token is not a match either", T(7, 3), T(6, 3), { fresh: false, reason: "stale" }],
    ["fresh: same rules, same evidence", T(7, 3), T(7, 3), { fresh: true }],
  ] as const)("%s", (_, admitted, current, verdict) => {
    expect(freshness(admitted, current)).toEqual(verdict);
  });

  it.each([null, {}, { rulesVersion: "7", evidenceVersion: 3 }, { rulesVersion: -1, evidenceVersion: 3 },
    { rulesVersion: 7.5, evidenceVersion: 3 }, { rulesVersion: 7 }])("a malformed token %j is null, never 0", (raw) => {
    expect(parseRulesToken(raw)).toBeNull();
  });
});

/** A verified set. `open`: it carries an open account's snapshot (computed at FIXED_COMPUTED_AT);
 * otherwise it is a closed account's set with no snapshot (curated evidence only). */
function stamped(ids: Iterable<string>, options: Partial<{ revoked: boolean; flags: string[]; open: boolean }> = {}):
  VerifiedEligibleSet {
  const base = { marks: new Map(), epoch: 0, revoked: options.revoked ?? false,
    rulesKey: foodRulesKey({ dietPrefs: { flags: options.flags ?? [] } } as never) };
  if (!options.open) return Object.assign(new Set(ids), base);
  const open = openInputsFor(control);
  return Object.assign(new Set(ids), base, { open, meals: open.evidence });
}

function closedAccount(): { store: Store; ids: string[] } {
  const foods: Food[] = closedEligible(control, PANTRY).eligible;
  const store = defaultStore();
  const macros = { kcal: 2000, protein: 140, carbs: 220, fat: 65 };
  store.foods = Object.fromEntries(foods.map((food) => [food.id, { ...food }]));
  store.settings = { ...store.settings, onboardedAt: "2026-11-30T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true,
    mealsPerDay: 4, dietPrefs: { flags: [] }, activeTargetProfile: { revision: 1, training: macros, rest: macros,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
  return { store, ids: foods.map((food) => food.id) };
}

describe("a stale verified set on the phone generates nothing", () => {
  it("a revoked set, or one stamped under other diet flags, has no usable view", () => {
    const { store, ids } = closedAccount();
    expect(currentEligibleView(store.foods, store.settings, stamped(ids))?.ids.size).toBe(ids.length);
    expect(currentEligibleView(store.foods, store.settings, stamped(ids, { revoked: true }))).toBeUndefined();
    expect(currentEligibleView(store.foods, store.settings, stamped(ids, { flags: ["vegan"] }))).toBeUndefined();
  });

  it("resolveDay with a revoked or differently stamped set generates no meal on any of 14 dates", () => {
    const { store, ids } = closedAccount();
    const date = (i: number) => `2026-12-${String(14 + i).padStart(2, "0")}`;
    // Non-vacuity: the same foods with a current set do plan meals.
    expect(resolveDay(store, date(0), 0, stamped(ids)).slots.some((slot) => slot.meal !== null)).toBe(true);
    for (const set of [stamped(ids, { revoked: true }), stamped(ids, { flags: ["vegan"] })]) {
      for (let i = 0; i < 14; i++) {
        expect(resolveDay(store, date(i), 0, set).slots.filter((slot) => slot.meal !== null)).toEqual([]);
      }
    }
  });

  it("snapshot inputs older than 7 days are not used: no open pool, no evidence", () => {
    const set = stamped([], { open: true });
    const computed = Date.parse(FIXED_COMPUTED_AT);
    expect(openWorldOf(set, computed + SNAPSHOT_MAX_AGE_MS)).toBeDefined();
    expect(mealEvidenceOf(set, computed + SNAPSHOT_MAX_AGE_MS)).not.toBeNull();
    expect(openWorldOf(set, computed + SNAPSHOT_MAX_AGE_MS + 1)).toBeUndefined();
    expect(mealEvidenceOf(set, computed + SNAPSHOT_MAX_AGE_MS + 1)).toBeNull();
    expect(openWorldOf(stamped([], { revoked: true, open: true }), computed)).toBeUndefined();
    expect(mealEvidenceOf(stamped([], { revoked: true, open: true }), computed)).toBeNull();
  });

  it("planDay with no usable evidence returns no plate and a named shortage in every slot", () => {
    const open = openInputsFor(control);
    const slots = slotsFor(5);
    const plan = planDay("2026-12-14", slots, open.foods, undefined, null, open.taste, open.ranking);
    expect(plan.plates).toEqual([]);
    expect(plan.shortages.map((row) => row.slot)).toEqual(slots.map((slot) => slot.id));
    for (const row of plan.shortages) expect(row.shortage.reason.length).toBeGreaterThan(0);
  });
});
