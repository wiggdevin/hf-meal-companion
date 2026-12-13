/**
 * The stored food-mark cache, read only: the ref ids a food resolved to and this phone's latest
 * Favored/Avoid mark per food name. `lib/foods/prefs-client.ts` owns every write; this half is apart so
 * a light reader (`lib/recipes/local-avoid.ts`) does not load the whole sync client.
 */
export const FOOD_PREF_REFS_KEY = "meal-companion:food-pref-refs";
export const MEMBERSHIP_CACHE_PREFIX = "membership:";

/** One map per account, so a second sign-in on the same browser starts empty. */
export type StoredPrefRefs<T = unknown> = Record<string, Record<string, T>>;

let last: { raw: string | null; parsed: StoredPrefRefs } = { raw: null, parsed: {} };

/** The stored blob, parsed once per change. Never mutate it: a writer spreads it. */
export function readStoredPrefRefs(): StoredPrefRefs {
  try {
    const raw = localStorage.getItem(FOOD_PREF_REFS_KEY);
    if (raw === last.raw) return last.parsed;
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    last = { raw, parsed: typeof parsed === "object" && parsed !== null ? parsed as StoredPrefRefs : {} };
    return last.parsed;
  } catch {
    return {};
  }
}
