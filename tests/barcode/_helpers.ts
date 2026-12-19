import { vi } from "vitest";
import type { BarcodeMatch } from "@/lib/barcode/client";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

export const GTIN = "04006381333931";
export const NOW = new Date("2026-09-19T12:00:00.000Z");
export const NOW_ISO = NOW.toISOString();
export const REF_ID = "11111111-1111-4111-8111-111111111111";
export const RULES = [{ user_id: "user-a", ...TEST_PROFILE }];
export const BASE_MATCH: BarcodeMatch = {
  foodRefId: REF_ID, catalogFoodId: 12, revisionId: 34, description: "Apple & blueberry pouch",
  brand: "Ella's Kitchen", source: "off", qualityClass: "crowd", qualityFlags: [],
  per100g: { energy_kcal: 60, iron: null },
  portions: [{ id: 5, description: "1 pouch (90 g)", gramWeight: 90, isDefault: true }],
  ingredientsText: "Apple juice concentrate", allergenTags: ["apple"],
  attribution: "Data from Open Food Facts (ODbL)", policy: { verdict: "blocked", reason: "allergen:apple" },
};
export const FDC_POUCH = {
  fdcId: 1, description: "POUCH", gtinUpc: "4006381333931",
  foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 60 }],
};
export const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
export const mockFetch = (res: Response) => vi.fn().mockResolvedValue(res) as unknown as typeof fetch;
export const emptyBarcodeTables = () => ({
  catalog_barcodes: [] as Record<string, unknown>[], constraint_profiles: [] as Record<string, unknown>[],
  catalog_food_revisions: [] as Record<string, unknown>[], catalog_barcode_lookups: [] as Record<string, unknown>[],
});
