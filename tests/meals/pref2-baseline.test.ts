// Phase 18 W7 acceptance 1: without taste `z`, rankPlates/planDay match the plain ranking's 365-date golden.
// Regenerate: UPDATE_PREF2_GOLDEN=1 pnpm vitest run tests/meals/pref2-baseline.test.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planDay, type DaySlot } from "@/lib/meals/day";
import { rankPlates } from "@/lib/meals/plate";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { BREAKFAST, eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { datesFrom } from "./_helpers";
const GOLDEN = new URL("./__golden__/pref2-baseline.golden.json", import.meta.url);
const FOODS = eats(...Object.values(F)), SNACK = { kcal: 300, protein: 20, carbs: 30, fat: 10 };
const SLOTS: DaySlot[] = [{ id: "meal-1", clock: "07:30", target: BREAKFAST }, { id: "meal-2", clock: "12:30", target: MAIN },
  { id: "meal-3", clock: "15:30", target: SNACK }, { id: "meal-4", clock: "19:00", target: MAIN }];
const EVIDENCE: MealEvidence = { accountId: "acct-golden", computedAt: "2026-01-01T00:00:00.000Z",
  history: { "tofu, firm": { breakfast: 0.9 }, paneer: { lunch: 0.8, dinner: 0.7 } } };
describe("W7 acceptance 1: no taste values, byte-identical to the plain ranking", () => {
  it("matches the 365-date golden file", () => {
    const actual = Object.fromEntries(datesFrom("2026-01-01", 365).map((date, i) => {
      const evidence = i % 2 ? EVIDENCE : undefined, taste = i % 3 === 0 ? {} : undefined;
      const plan = planDay(date, SLOTS, FOODS, undefined, evidence, taste);
      const snack = rankPlates({ date, slot: "meal-3", occasion: "snack", target: SNACK, foods: FOODS,
        ...(evidence ? { evidence } : {}), ...(taste ? { taste } : {}) });
      return [date, createHash("sha256").update(JSON.stringify({ plan, snack })).digest("hex")];
    }));
    if (process.env.UPDATE_PREF2_GOLDEN === "1") {
      writeFileSync(GOLDEN, `${JSON.stringify({ source: "plain ranking, no taste values", dates: actual }, null, 1)}\n`);
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as { dates: Record<string, string> };
    expect([Object.keys(golden.dates).length, actual]).toEqual([365, golden.dates]);
  }, 120_000);
});
