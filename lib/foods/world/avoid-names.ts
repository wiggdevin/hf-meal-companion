/** Names checked against Avoid families for universe items (shared by server admission and phone live pool). */
import { baseFoodName, familyForms } from "@/lib/foods/base-name";

const FORM_PREFIX = /^(?:canned|smoked|frozen|dried|fresh|cooked|raw|roasted|grilled|baked|boiled|steamed|ground|sliced|whole)\s+/;

export function universeAvoidNames(item: Readonly<{ name: string; sr: string }>): string[] {
  const base = item.name.split(",")[0].trim().toLowerCase();
  const stripped = base.replace(FORM_PREFIX, "");
  return stripped !== base && stripped.length > 0 ? [item.name, item.sr, stripped] : [item.name, item.sr];
}

/** Is one of these names in an Avoid family? "Egg" is left out for a mark on "Eggs" too. A name from storage can be anything. */
export const inAvoidFamily = (names: readonly (string | null | undefined)[], families: ReadonlySet<string>): boolean =>
  families.size > 0 && names.some((name) => { const key = typeof name === "string" ? baseFoodName(name) : ""; return key.length > 0 && familyForms(key).some((form) => families.has(form)); });
