/**
 * The stored food-mark cache: the ref ids a food resolved to and this phone's latest Favored/Avoid
 * mark per food name. `lib/foods/prefs-client.ts` makes every write; this half is apart so a light
 * reader (`lib/recipes/local-avoid.ts`) does not load the whole sync client.
 *
 * An entry localStorage refuses (it is full or off) is held in memory, so a mark still holds here at
 * once. A reload loses that copy: the queued op brings it back (`restoreQueuedMemberships`).
 */
export const FOOD_PREF_REFS_KEY = "meal-companion:food-pref-refs";
export const MEMBERSHIP_CACHE_PREFIX = "membership:";

/** One map per account, so a second sign-in on the same browser starts empty. */
export type StoredPrefRefs<T = unknown> = Record<string, Record<string, T>>;

let last: { raw: string | null; parsed: StoredPrefRefs } = { raw: null, parsed: {} };
/** The entries localStorage refused, read over the stored blob until a write succeeds. */
let unsaved: StoredPrefRefs = {};

type Revs = { rev?: unknown; sentRev?: unknown } | undefined;
const revOf = (entry: unknown) => Number((entry as Revs)?.rev ?? -1);
/** What the mark's own tap asked for: a server revision (`rev`) given to an older mark outranks nothing. */
const hintOf = (entry: unknown) => Number((entry as Revs)?.sentRev ?? revOf(entry));

/** The stored blob with the unsaved entries over it; another tab's later mark stands. */
function withUnsaved(stored: StoredPrefRefs): StoredPrefRefs {
  const merged = { ...stored };
  for (const [userId, entries] of Object.entries(unsaved)) {
    merged[userId] = { ...stored[userId], ...Object.fromEntries(Object.entries(entries)
      .filter(([key, entry]) => hintOf(stored[userId]?.[key]) <= revOf(entry))) };
  }
  return merged;
}

/** The stored blob, parsed once per change. Never mutate it: every write goes through the one below. */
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

/** Write these entries of one account's map. Never throws: what cannot be stored is held in memory. */
export function writeStoredPrefRefs(userId: string, entries: Readonly<Record<string, unknown>>): void {
  const stored = readStoredPrefRefs();
  try {
    localStorage.setItem(FOOD_PREF_REFS_KEY,
      JSON.stringify({ ...stored, [userId]: { ...stored[userId], ...entries } }));
    unsaved = {};
  } catch {
    unsaved = { ...unsaved, [userId]: { ...unsaved[userId], ...entries } };
    last = { raw: last.raw, parsed: withUnsaved(last.parsed) };
  }
}

/** What a new page does: the stored blob stays, the copy in memory is gone. */
export function forgetUnsavedPrefRefs(): void {
  unsaved = {};
  last = { raw: null, parsed: {} };
}
