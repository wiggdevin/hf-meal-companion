/**
 * The normalized full name of a shopping line (Phase 20 1a, spec D4): accents folded, lower case,
 * whitespace collapsed. Unlike the base-name key of Favored and Avoid marks it keeps the text
 * after a comma, so "Broccoli, frozen" and "Broccoli, raw" stay apart. Section overrides (S2) and
 * the price book's name keys (B1) both use it. Pure; runs on the server and the phone.
 */
export function normalizedNameKey(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .trim().replace(/\s+/g, " ");
}

/** The longest stored name key (`user_aisle_overrides.name_key`, spec D9). */
export const NAME_KEY_MAX = 200;
