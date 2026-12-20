/** Names checked against Avoid families for universe items (shared by server admission and phone live pool). */
const FORM_PREFIX = /^(?:canned|smoked|frozen|dried|fresh|cooked|raw|roasted|grilled|baked|boiled|steamed|ground|sliced|whole)\s+/;

export function universeAvoidNames(item: Readonly<{ name: string; sr: string }>): string[] {
  const base = item.name.split(",")[0].trim().toLowerCase();
  const stripped = base.replace(FORM_PREFIX, "");
  return stripped !== base && stripped.length > 0 ? [item.name, item.sr, stripped] : [item.name, item.sr];
}
