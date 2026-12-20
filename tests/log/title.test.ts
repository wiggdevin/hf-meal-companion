import { expect, it } from "vitest";
import { buildCommitRequest, buildMealCommitRequest } from "@/lib/log-client";
import { logCommitRequestSchema } from "@/lib/log/contract";
import { cardFromRequest, entryPatchFromRow } from "@/lib/log/reconcile";
import type { LoggedFood } from "@/lib/types";

const ENTRY = "11111111-1111-4111-8111-111111111111";
const ITEM = { id: "22222222-2222-4222-8222-222222222222", foodRefId: "33333333-3333-4333-8333-333333333333",
  revision: { revision_id: 77 }, grams: 140, qty: 140, unit: "g" };
const BASE = { entryId: ENTRY, eatenAt: new Date("2026-09-20T12:00:00.000Z"), tz: "UTC", slot: "snack" as const, items: [ITEM] };
const M = { kcal: 300, protein: 30, carbs: 25, fat: 8 };

it("threads, preserves, clears, and rebuilds log entry titles", () => {
  const req = buildCommitRequest({ ...BASE, title: "  Spaghetti bolognese  " });
  const bare = buildCommitRequest(BASE), cleared = buildCommitRequest({ ...BASE, title: null });
  const meal = buildMealCommitRequest({ entryId: ENTRY, eatenAt: BASE.eatenAt, tz: "UTC", slot: "meal-1", title: "Eggs on toast",
    items: [{ itemId: ITEM.id, foodRefId: ITEM.foodRefId, revision: { revision_id: 77 } as never,
      grams: 140, qty: 140, unit: "g", portionId: null }] });
  const existing = { id: ENTRY, foodId: "meal", name: "Old title", portionLabel: "2 items", qty: 1, grams: 240,
    macros: M, at: "2026-09-20T12:00:00.000Z", items: [
      { id: "a", seq: 1, food_ref_id: "ref-a", grams: 140, qty: 140, unit: "g", snapshot: {},
        foodId: "chicken", name: "chicken", portionLabel: "140 g", macros: { kcal: 200, protein: 30, carbs: 0, fat: 7 } },
      { id: "b", seq: 2, food_ref_id: "ref-b", grams: 100, qty: 100, unit: "g", snapshot: {},
        foodId: "rice", name: "rice", portionLabel: "100 g", macros: { kcal: 100, protein: 0, carbs: 25, fat: 1 } },
    ] } satisfies LoggedFood;
  const prior = { name: "Chicken soup", items: [{ name: "Chicken" }],
    macros: { kcal: 220, protein: 28, carbs: 12, fat: 7 } } as LoggedFood;
  const unnamed = { name: "Logged meal", items: [{ name: "chicken" }, { name: "rice" }], macros: M } as LoggedFood;
  expect([
    req, logCommitRequestSchema.parse(req).title, "title" in bare, cleared.title, logCommitRequestSchema.parse(cleared).title,
    meal.title, cardFromRequest(req),
    entryPatchFromRow(cardFromRequest(bare), { title: "Spaghetti bolognese", slot: "snack", rev: 2, items: [] }),
    entryPatchFromRow(existing, { title: null, rev: 2, items: [] }),
    cardFromRequest(bare, prior), cardFromRequest(bare, unnamed).name,
  ]).toEqual([
    expect.objectContaining({ title: "Spaghetti bolognese", slot: "snack" }), "Spaghetti bolognese", false, null, null,
    "Eggs on toast", expect.objectContaining({ name: "Spaghetti bolognese", slot: "snack" }),
    expect.objectContaining({ name: "Spaghetti bolognese", slot: "snack", rev: 2 }),
    expect.objectContaining({ name: "Chicken & rice", rev: 2 }),
    expect.objectContaining({ name: "Chicken soup", items: [{ name: "Chicken" }], macros: prior.macros }),
    "Chicken & rice",
  ]);
});
