/** Sheet index, default-off feature flags, and render specs for ScanAttachmentSheet, SwapSheet, and FoodDetailSheet. */
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import ScanAttachmentSheet from "@/components/coach/attachments/ScanAttachmentSheet";
import FoodDetailSheet from "@/components/FoodDetailSheet";
import SwapSheet from "@/components/SwapSheet";
import { readAppCapabilities } from "@/lib/capabilities";
import { catalogSearchEnabled } from "@/lib/catalog-client";
import { publicCaptureMethods, publicFeatureScan } from "@/lib/capture/public-flags";
import { enabledMethods } from "@/lib/capture/flags";
import type { Meal } from "@/lib/types";
import { has, noop } from "./_kit";

const MEAL: Meal = {
  id: "m1", name: "Chicken and rice", slot: "meal-2",
  components: [{ name: "Chicken", qty: 150, unit: "g", role: "protein", macros: { kcal: 250, protein: 46, carbs: 0, fat: 6 } }],
  macros: { kcal: 250, protein: 46, carbs: 0, fat: 6 }, prepMinutes: 10, tags: [],
};
const ENV_KEYS = ["NEXT_PUBLIC_FEATURE_SCAN", "NEXT_PUBLIC_CATALOG_SEARCH", "NEXT_PUBLIC_CAPTURE_METHODS"] as const;
const SAVED = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of ENV_KEYS) { if (SAVED[k] === undefined) delete process.env[k]; else process.env[k] = SAVED[k]; } });

describe("the sheet and flag specs of record", () => {
  it.each([
    "tests/client/capture-methods.test.ts", "tests/barcode/confirm.test.ts", "tests/speed/scan-card.test.ts",
    "tests/today/log-food-sheet-favorites.test.tsx", "tests/today/log-food-sheet-submit-guard.test.ts",
    "tests/health/health-sources-sheet.test.tsx", "tests/recipes/recipe-sheet.test.tsx",
    "tests/recipes/recipe-sheet-offline.test.tsx", "tests/foods/food-sheet-membership.test.tsx",
    "tests/plan/edit-slot-sheet.test.tsx", "tests/today/day-type-toggle.test.tsx",
    "components/NoteSheet.test.tsx", "tests/coach/editors/sheets.test.tsx",
    "tests/settings/estimator-flags.test.ts", "tests/today/estimator-flags.test.ts", "tests/activity/prompt.test.ts",
  ])("keeps %s", (spec) => { expect(existsSync(new URL(`../../${spec}`, import.meta.url))).toBe(true); });
});

it("keeps coach, barcode scan, capture methods, and catalog search flags off by default", () => {
  expect([readAppCapabilities({}).coach, readAppCapabilities({ COACH_ENABLED: "maybe" }).coach, readAppCapabilities({ COACH_ENABLED: "1" }).coach]).toEqual([false, false, true]);
  expect([readAppCapabilities({}).scan, readAppCapabilities({ FEATURE_SCAN: "1" }).scan]).toEqual([false, true]);
  delete process.env.NEXT_PUBLIC_FEATURE_SCAN; expect(publicFeatureScan()).toBe(false);
  process.env.NEXT_PUBLIC_FEATURE_SCAN = "1"; expect(publicFeatureScan()).toBe(true);
  expect([readAppCapabilities({}).captureMethods, enabledMethods("")]).toEqual([[], []]);
  expect(enabledMethods("text,photo")).toContain("text");
  delete process.env.NEXT_PUBLIC_CAPTURE_METHODS; expect(publicCaptureMethods()).toBeUndefined();
  delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; expect(catalogSearchEnabled()).toBe(false);
  process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1"; expect(catalogSearchEnabled()).toBe(true);
});

it("renders ScanAttachmentSheet closed/open, SwapSheet options/current pick/back to rotation, and FoodDetailSheet per-100 g/portions/ingredients", () => {
  expect(html(<ScanAttachmentSheet open={false} onClose={noop} onAttachment={noop} />)).toBe("");
  has(html(<ScanAttachmentSheet open onClose={noop} onAttachment={noop} />), ["Scan", "Starting the camera…"]);
  const swap = (currentMealId: string, isDefaultPick: boolean) => html(
    <SwapSheet slot="meal-2" options={[MEAL]} currentMealId={currentMealId} isDefaultPick={isDefaultPick}
      onSelect={noop} onUseRotation={noop} onClose={noop} />,
  );
  has(swap("m1", false), ["Chicken and rice", "text-charcoal"], ["NaN"]);
  has(swap("", true), ["Today&#x27;s pick", "text-charcoal"]);
  const detail = (over: object) => html(
    <FoodDetailSheet onClose={noop} detail={{
      id: 1, description: "Rolled oats", brand: null,
      per100g: { energy_kcal: 379, protein: 13 }, portions: [], ingredients: [], ...over,
    } as never} />,
  );
  has(detail({}), ["Rolled oats"], [/Portions|Ingredients|NaN/]);
  has(detail({ portions: [{ id: 7, description: "1 bowl", gramWeight: 60, isDefault: true }] }), ["Portions", "1 bowl"]);
  has(detail({ ingredients: [{ name: "Oats" }, { name: "Salt" }] }), ["Ingredients", "Oats, Salt"]);
});
