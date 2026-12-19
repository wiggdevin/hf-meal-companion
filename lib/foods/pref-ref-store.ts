/** Stored food-mark cache, kept apart from prefs-client so light readers avoid the sync client. */
export const FOOD_PREF_REFS_KEY = "meal-companion:food-pref-refs";
export const MEMBERSHIP_CACHE_PREFIX = "membership:";

export type StoredPrefRefs<T = unknown> = Record<string, Record<string, T>>;

let last: { raw: string | null; parsed: StoredPrefRefs } = { raw: null, parsed: {} };
let unsaved: StoredPrefRefs = {}; // held in memory when localStorage refuses writes

type Revs = { rev?: unknown; sentRev?: unknown } | undefined;
const revOf = (entry: unknown) => Number((entry as Revs)?.rev ?? -1);
const hintOf = (entry: unknown) => Number((entry as Revs)?.sentRev ?? revOf(entry));

function withUnsaved(stored: StoredPrefRefs): StoredPrefRefs {
  const merged = { ...stored };
  for (const [userId, entries] of Object.entries(unsaved)) {
    merged[userId] = {
      ...stored[userId],
      ...Object.fromEntries(Object.entries(entries).filter(([k, v]) => hintOf(stored[userId]?.[k]) <= revOf(v))),
    };
  }
  return merged;
}

export function readStoredPrefRefs(): StoredPrefRefs {
  try {
    const raw = localStorage.getItem(FOOD_PREF_REFS_KEY);
    if (raw === last.raw) return last.parsed;
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    last = { raw, parsed: withUnsaved(typeof parsed === "object" && parsed !== null ? parsed as StoredPrefRefs : {}) };
    return last.parsed;
  } catch {
    return unsaved;
  }
}

export function writeStoredPrefRefs(userId: string, entries: Readonly<Record<string, unknown>>): void {
  const stored = readStoredPrefRefs();
  try {
    localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ ...stored, [userId]: { ...stored[userId], ...entries } }));
    unsaved = {};
  } catch {
    unsaved = { ...unsaved, [userId]: { ...unsaved[userId], ...entries } };
    last = { raw: last.raw, parsed: withUnsaved(last.parsed) };
  }
}

export function forgetUnsavedPrefRefs(): void {
  unsaved = {};
  last = { raw: null, parsed: {} };
}
