// Strips only pure confirmations of a change to the shopping list before the food-rule scan: "added X to your list", "ticked off the X".
const CONFIRMATION = /^\W*(?:(?:done|got it|sure|okay|ok|all set)\W+)?(?:i(?:'ve| have)?\s+)?(?:just\s+)?(?:added|put)\s+(?:(?:and|&|,|both|also)\s*)*(?:on|to|onto)\s+(?:your|the)\s+(?:shopping\s+)?list\W*$/i;
const ADVICE = /\b(?:safe|fine|ok|okay|good|great|healthy|allowed|recommend\w*|should|perfect|suits?|compliant|free of)\b/i;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type ActionLike = { kind: string; names?: unknown; wishes?: unknown; lines?: unknown };
type Changed = { name?: unknown; to?: unknown; rename?: unknown; does?: unknown };
const changes = (actions: readonly ActionLike[]): Changed[] => actions.flatMap((a) => (a.kind === "change_shopping_list" ? [a.wishes, a.lines].flatMap((all) => (Array.isArray(all) ? all as Changed[] : [])) : []));

/** What comes on the list: the items that are added, and the new name of a line. */
export function shoppingItemNames(actions: readonly ActionLike[]): string[] {
  const names = [...actions.flatMap((a) => (a.kind === "add_to_shopping_list" && Array.isArray(a.names) ? a.names : [])),
    ...changes(actions).map((c) => (c.does === "rename" ? c.to : c.rename))]
    .filter((n): n is string => typeof n === "string" && n.trim() !== "");
  return [...new Map(names.map((n) => [n.trim().toLowerCase().replace(/\s+/g, " "), n.trim()])).values()];
}

const CHANGED = /\b(?:un)?(?:ticked|checked|crossed)\b|\b(?:removed|took|taken|deleted|renamed|changed|noted|updated|marked)\b|\bno longer on\b/i;
const OPENER = /^\W*(?:ok|okay|sure|done|got it|all set)\b[\s,.!:-]*/i;
/** No word here can say that a food is fine, or to eat it: not "ok", "with" or "put". */
const ONLY_THAT = new Set(("a added again all also and are as at back both cart changed checked crossed deleted done from i i've in is it items just list longer marked no note noted of off on out removed "
  + "renamed shopping taken the them they ticked to took too unchecked unticked updated was were your").split(" "));
/** The line "Whole milk" is "the milk" in the answer. */
const shorter = (name: string): string[] => { const words = name.split(",")[0].trim().split(/\s+/); return [name.trim(), ...words.map((_, i) => words.slice(i).join(" "))]; };
/** "Removed the milk and ticked off the eggs." tells what happened to lines, and offers nobody a food. Any other word in it gets the full check, and so does the text of a note. */
function withoutLineChanges(text: string, actions: readonly ActionLike[]): string {
  const said = changes(actions).flatMap((c) => [c.name, c.does === "note" ? null : c.to, c.rename]).filter((n): n is string => typeof n === "string" && n.trim() !== "").flatMap(shorter);
  if (!said.length) return text;
  const items = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(said)].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(/(?<=[.!?])\s+/).filter((sentence) => {
    const rest = sentence.replace(/[\u2018\u2019]/g, "'").replace(OPENER, "").replace(items, " ").replace(/\bI have\b/g, "I");
    return !CHANGED.test(rest) || !(rest.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).every((word) => ONLY_THAT.has(word));
  }).join(" ");
}

export function withoutShoppingConfirmations(all: string, actions: readonly ActionLike[]): string {
  const text = withoutLineChanges(all, actions);
  const names = shoppingItemNames(actions).sort((a, b) => b.length - a.length);
  if (!names.length || names.some((n) => ADVICE.test(n) || /[.!?;:]/.test(n))) return text;
  const items = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(/(?<=[.!?])\s+/).filter((s) => !CONFIRMATION.test(s.replace(items, " ").replace(/\s+/g, " ").trim())).join(" ");
}

export function withoutShoppingMirrors<T extends { name: string }>(suggestions: readonly T[], actions: readonly ActionLike[]): T[] {
  const listed = new Set(shoppingItemNames(actions).map((n) => n.toLowerCase()));
  return listed.size ? suggestions.filter((card) => !listed.has(card.name.trim().toLowerCase())) : [...suggestions];
}
