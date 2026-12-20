/** FoodData Central Branded provider client (uses `x-api-key` header and shared allowlisted fetch). */
import { normalizeGtin, providerCode } from "@/lib/barcode/gtin";
import { fetchProviderJson, type ProviderFailure } from "@/lib/catalog/off";

export const FDC_HOST = "api.nal.usda.gov";
export type FdcNutrient = { nutrientId: number; nutrientName?: string; unitName?: string; value?: number };
export type FdcBrandedFood = {
  fdcId: number; description: string; brandOwner?: string; brandName?: string; gtinUpc?: string;
  ingredients?: string; servingSize?: number; servingSizeUnit?: string;
  householdServingFullText?: string; publishedDate?: string; foodNutrients?: FdcNutrient[];
  brandedFoodCategory?: string;
};

export async function fetchFdcBranded(
  gtin14: string, deps: { fetchFn?: typeof fetch; signal?: AbortSignal } = {},
): Promise<FdcBrandedFood | ProviderFailure> {
  const key = process.env.FDC_API_KEY;
  if (!key) return { status: 401 };
  const url = `https://${FDC_HOST}/fdc/v1/foods/search?query=${providerCode(gtin14)}&dataType=Branded&pageSize=5`;
  const res = await fetchProviderJson<{ foods?: FdcBrandedFood[] }>(
    url, FDC_HOST, { "x-api-key": key, accept: "application/json" }, deps,
  );
  if (!res.ok) return res.failure;
  return (res.data.foods ?? []).find((f) => normalizeGtin(f.gtinUpc ?? "") === gtin14) ?? { status: 404 };
}
