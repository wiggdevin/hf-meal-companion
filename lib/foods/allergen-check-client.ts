/** Client helper for `POST /api/foods/allergen-check` (shared by barcode card and FoodSheet). */
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";

export type AllergenCheckOptions = {
  fetchImpl?: typeof fetch; account?: AccountHandle;
  allergenKeys: string[]; expectedRevisions: Record<string, number>;
};

export async function postAllergenCheck(
  foodRefIds: string[], checked: boolean, opts: AllergenCheckOptions,
): Promise<{ allergens?: unknown; foodKeys?: unknown } | null> {
  const h = opts.account ?? accountHandle();
  const res = await accountFetch(h, "/api/foods/allergen-check", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      foodRefIds, checked, allergenKeys: opts.allergenKeys, expectedRevisions: opts.expectedRevisions,
    }),
  }, { budget: "commit", fetchImpl: opts.fetchImpl });
  return res.ok ? accountJson<{ allergens?: unknown; foodKeys?: unknown }>(h, res) : null;
}

export async function markAllergenChecked(
  foodRefIds: string[], checked: boolean, opts: AllergenCheckOptions,
): Promise<boolean> {
  try {
    const body = await postAllergenCheck(foodRefIds, checked, opts);
    return Array.isArray(body?.foodKeys) && body.foodKeys.length > 0;
  } catch (e) {
    rethrowAccountChanged(e);
    return false;
  }
}
