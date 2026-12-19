import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbFood, logPortionsFor, mineAsDb, searchFoods } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetFoodRefCache } from "@/lib/log-client";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood, MINTED_REF } from "./_fixtures";

const spies = vi.hoisted(() => ({ commit: vi.fn(), adopt: vi.fn() }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()), commitLogEntry: spies.commit,
}));
vi.mock("@/lib/foods/adopt-client", async (o) => ({
  ...(await o<typeof import("@/lib/foods/adopt-client")>()), adoptUserFood: spies.adopt,
}));

import { labelCard, logLabelFood, pickForCard, sheetCard } from "@/components/LogFoodSheet.picks";
import { starterFood } from "@/lib/foods/starter";
import { preparePickedCommit } from "@/lib/log/picked-commit";

const LABEL = makeFood("bar-own", "protein", { protein: 6, carbs: 7, fat: 2 }, { name: "Protein bar", updatedAt: "2026-11-01T00:00:00.000Z" });
const STEW = makeFood("stew-own", "protein", { protein: 20, carbs: 15, fat: 8 }, { name: "Grandma stew", unit: "cup", updatedAt: "2026-11-01T00:00:00.000Z" });
const AT = "2026-11-02T17:00:00.000Z";
const CHICKEN_DB = dbFood(searchFoods("chicken breast roasted").find((h) => h.source === "db")!.id)!;

async function shownAndStored(food: Food, label: string, qty: number) {
  const db = mineAsDb(food);
  const portion = logPortionsFor(db).find((p) => p.label === label)!;
  const mine = { [food.id]: food };
  const shown = sheetCard(db, portion, qty, { id: `c-${label}-${qty}`, at: AT }, mine);
  const prepared = await preparePickedCommit({ picks: [pickForCard(db, shown, mine)], slot: "meal-1" });
  if (prepared.status !== "ready") throw new Error(prepared.status);
  return { shown, item: prepared.req.items[0], stored: prepared.entry };
}

beforeEach(async () => {
  await resetTestAccount();
  resetFoodRefCache();
  vi.clearAllMocks();
  spies.adopt.mockImplementation(async () => MINTED_REF);
  spies.commit.mockImplementation(async () => ({ status: "queued" }));
});

describe("pickForCard", () => {
  const banana = starterFood("banana", "eats");
  const butter = starterFood("butter", "eats");

  it("stores starter banana/butter and bundled food macros and grams exactly as shown", async () => {
    expect((await shownAndStored(banana, "1 each", 1)).item).toMatchObject({ grams: 118, qty: 1, unit: "whole" });
    const hundred = await shownAndStored(banana, "100 g", 1);
    expect(hundred.item).toMatchObject({ grams: 100, qty: 1, unit: "portion" });
    expect(hundred.stored.grams).toBe(100);
    for (const food of [butter, banana]) {
      const labels = logPortionsFor(mineAsDb(food)).map((p) => p.label);
      expect(labels).toContain("100 g");
      for (const label of labels) {
        for (const qty of [0.25, 1, 1.75, 2.5, 7]) {
          const { shown, stored } = await shownAndStored(food, label, qty);
          expect(stored.macros, `${qty} × ${label} ${food.name}`).toEqual(shown.macros);
          expect(stored.grams, `${qty} × ${label} ${food.name}`).toBe(shown.grams);
        }
      }
    }
    expect((await shownAndStored(butter, "100 g", 1)).shown.macros.kcal).toBe(734);
    for (const portion of logPortionsFor(CHICKEN_DB)) {
      for (const qty of [0.25, 1, 1.75, 3]) {
        const shown = sheetCard(CHICKEN_DB, portion, qty, { id: `b-${portion.label}-${qty}`, at: AT }, {});
        const prepared = await preparePickedCommit({ picks: [pickForCard(CHICKEN_DB, shown, {})], slot: "meal-1" });
        if (prepared.status !== "ready") throw new Error(prepared.status);
        expect(prepared.entry.macros).toEqual(shown.macros);
        expect(prepared.req.items[0].grams).toBe(shown.grams);
      }
    }
  });

  it("keeps bundled cards untouched and preserves massUnknown on the sheet card", () => {
    const c: LoggedFood = {
      id: "c1", foodId: CHICKEN_DB.id, name: "x", portionLabel: "1 each", qty: 1, grams: 0,
      macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, at: AT,
    };
    expect(pickForCard(CHICKEN_DB, c, {})).toEqual({ source: "bundled", card: c });
    const db = mineAsDb(STEW);
    const shown = sheetCard(db, logPortionsFor(db)[0], 2, { id: "stew-shown", at: AT }, { [STEW.id]: STEW });
    expect(shown).toMatchObject({ massUnknown: true, qty: 2 });
  });
});

describe("logLabelFood", () => {
  it("commits weighed and unknown-mass labels, handles refusal, and mints unique unit-based cards", async () => {
    const logged = await logLabelFood(LABEL, "meal-1", new Date(AT));
    const req = spies.commit.mock.calls[0][0] as LogCommitRequest;
    expect(req.items).toMatchObject([{ food_ref_id: MINTED_REF, qty: 1, unit: "oz" }]);
    expect(logged).toMatchObject({ kind: "committed", date: req.local_date, entry: { id: req.entry_id } });
    const stew = await logLabelFood(STEW, "meal-1");
    expect((spies.commit.mock.calls[1][0] as LogCommitRequest).items[0]).toMatchObject({
      grams: null, qty: 1, per_unit: { protein: 20, carbohydrate: 15, fat_total: 8 },
    });
    expect(stew).toMatchObject({ kind: "committed", entry: { foodId: STEW.id, massUnknown: true, macros: { protein: 20, carbs: 15, fat: 8 } } });
    spies.commit.mockResolvedValueOnce({ status: "refused" });
    expect(await logLabelFood(LABEL, "meal-1")).toEqual({ kind: "refused", message: "The server would not take that one. Try again." });
    const db = mineAsDb(LABEL);
    const card = labelCard(LABEL, new Date(0));
    expect({ ...card, id: "x" }).toEqual({
      ...sheetCard(db, db.portions[0], 1, { id: "x", at: new Date(0).toISOString() }, { [LABEL.id]: LABEL }), id: "x",
    });
    expect(card).toMatchObject({ qty: 1, grams: 28.3495 });
    expect(labelCard(LABEL, new Date(0)).id).not.toBe(card.id);
    expect(card.id).toMatch(/^0-[0-9a-f]{8}-lbl$/);
  });
});
