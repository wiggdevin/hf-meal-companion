/** Posts a single bound ref's label check (catalog ref preferred) via `/api/foods/allergen-check`. */
import { accountHandle, rethrowAccountChanged } from "@/lib/device/account";
import { postAllergenCheck } from "@/lib/foods/allergen-check-client";
import { readPrefRefCache } from "@/lib/foods/prefs-client";

export async function markFoodLabelChecked(
  foodId: string, checked: boolean,
  opts: { fetchImpl?: typeof fetch; allergenKeys: string[]; expectedRevisions: Record<string, number>; foodRefId?: string | null },
): Promise<string[] | null> {
  try {
    const h = accountHandle();
    const cached = readPrefRefCache(h.userId)[foodId];
    const foodRefId = opts.foodRefId !== undefined ? opts.foodRefId : (cached?.catalogRefId ?? cached?.userRefId);
    if (!foodRefId) return null;
    const body = await postAllergenCheck([foodRefId], checked, { ...opts, account: h });
    return Array.isArray(body?.foodKeys) && body.foodKeys.length > 0 && Array.isArray(body.allergens)
      ? body.allergens.filter((item): item is string => typeof item === "string") : null;
  } catch (e) {
    rethrowAccountChanged(e);
    return null;
  }
}
