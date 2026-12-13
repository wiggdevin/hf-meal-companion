/**
 * The names an Avoid family is matched against for a universe item. One module for both sides: the
 * server's admission (lib/foods/world/admission.ts) and the phone's live pool
 * (lib/meals/open-world.ts), so a mark made on this phone keeps out, before it syncs, exactly what
 * the server keeps out after it. Pure, with no policy import, so the phone bundle stays small.
 */

/**
 * A leading form word on a curated universe name ("Canned salmon, pink", "Smoked salmon"): the
 * food is still the noun after it. Read only for a universe item's Avoid check, never for a mark:
 * a mark's family stays the first comma segment (lib/foods/base-name.ts).
 */
const FORM_PREFIX = /^(?:canned|smoked|frozen|dried|fresh|cooked|raw|roasted|grilled|baked|boiled|steamed|ground|sliced|whole)\s+/;

/**
 * The curated name, the SR description and the curated name less a leading form word, so an Avoid
 * on "salmon" also keeps "Canned salmon, pink" out of generated plates. Excluding more is the safe
 * side for generation; a mark written by the user still names exactly its own family.
 */
export function universeAvoidNames(item: Readonly<{ name: string; sr: string }>): string[] {
  const base = item.name.split(",")[0].trim().toLowerCase();
  const stripped = base.replace(FORM_PREFIX, "");
  return stripped !== base && stripped.length > 0 ? [item.name, item.sr, stripped] : [item.name, item.sr];
}
