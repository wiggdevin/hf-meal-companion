// Strips only pure "added X to your list" confirmations before the food-rule scan.
const CONFIRMATION = /^\W*(?:(?:done|got it|sure|okay|ok|all set)\W+)?(?:i(?:'ve| have)?\s+)?(?:just\s+)?(?:added|put)\s+(?:(?:and|&|,|both|also)\s*)*(?:on|to|onto)\s+(?:your|the)\s+(?:shopping\s+)?list\W*$/i;
const ADVICE = /\b(?:safe|fine|ok|okay|good|great|healthy|allowed|recommend\w*|should|perfect|suits?|compliant|free of)\b/i;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type ActionLike = { kind: string; names?: unknown };

export function shoppingItemNames(actions: readonly ActionLike[]): string[] {
  const names = actions.flatMap((a) => (a.kind === "add_to_shopping_list" && Array.isArray(a.names) ? a.names : []))
    .filter((n): n is string => typeof n === "string" && n.trim() !== "");
  return [...new Map(names.map((n) => [n.trim().toLowerCase().replace(/\s+/g, " "), n.trim()])).values()];
}

export function withoutShoppingConfirmations(text: string, actions: readonly ActionLike[]): string {
  const names = shoppingItemNames(actions).sort((a, b) => b.length - a.length);
  if (!names.length || names.some((n) => ADVICE.test(n) || /[.!?;:]/.test(n))) return text;
  const items = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(/(?<=[.!?])\s+/).filter((s) => !CONFIRMATION.test(s.replace(items, " ").replace(/\s+/g, " ").trim())).join(" ");
}

export function withoutShoppingMirrors<T extends { name: string }>(suggestions: readonly T[], actions: readonly ActionLike[]): T[] {
  const listed = new Set(shoppingItemNames(actions).map((n) => n.toLowerCase()));
  return listed.size ? suggestions.filter((card) => !listed.has(card.name.trim().toLowerCase())) : [...suggestions];
}
