// Strips only pure confirmations of a change to the shopping list or the kitchen before the food-rule scan: "added X to your list", "ticked off the X".
const CONFIRMATION = /^\W*(?:(?:done|got it|sure|okay|ok|all set)\W+)?(?:i(?:'ve| have)?\s+)?(?:just\s+)?(?:added|put)\s+(?:(?:and|&|,|both|also)\s*)*(?:on|to|onto)\s+(?:your|the)\s+(?:shopping\s+)?list\W*$/i;
const ADVICE = /\b(?:safe|fine|ok|okay|good|great|healthy|allowed|recommend\w*|should|perfect|suits?|compliant|free of)\b/i;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type ActionLike = { kind: string; names?: unknown; wishes?: unknown; lines?: unknown; have?: unknown; gone?: unknown };
type Changed = { name?: unknown; to?: unknown; rename?: unknown; does?: unknown; note?: unknown };
const changes = (actions: readonly ActionLike[]): Changed[] => actions.flatMap((a) => (a.kind === "change_shopping_list" || a.kind === "change_kitchen" ? [a.wishes, a.lines, a.have, a.gone].flatMap((all) => (Array.isArray(all) ? all as Changed[] : [])) : []));

/** What comes on the list: the items that are added, and the new name of a line. */
export function shoppingItemNames(actions: readonly ActionLike[]): string[] {
  const names = [...actions.flatMap((a) => (a.kind === "add_to_shopping_list" && Array.isArray(a.names) ? a.names : [])),
    ...changes(actions).map((c) => (c.does === "rename" ? c.to : c.rename))]
    .filter((n): n is string => typeof n === "string" && n.trim() !== "");
  return [...new Map(names.map((n) => [n.trim().toLowerCase().replace(/\s+/g, " "), n.trim()])).values()];
}

const CHANGED = /\b(?:un)?(?:ticked|checked|crossed)\b|\b(?:removed|took|taken|deleted|renamed|changed|noted|updated|marked)\b|\badded\b.*\b(?:kitchen|pantry)\b|\b(?:is|are) (?:all )?(?:gone|used up)\b|\b(?:no longer on|is off your|are off your|(?:added|put) (?:a|the|that|your) note)\b/i;
const OPENER = /^\W*(?:ok|okay|sure|done|got it|all set)\b[\s,.!:-]*/i;
const NO_LONGER = /\bno longer on\b/i;
/** No word here can say that a food is fine, or to eat it: not "ok", "with" or "put". */
const ONLY_THAT = new Set(("a added again all also and are as at back both but cart changed checked crossed deleted done everything except from gone i i've in is it items just kitchen list marked note noted now of off on out removed "
  + "pantry renamed shopping taken the them they ticked to took too unchecked unticked up updated used was were your").split(" "));
/** "2 cartons" says how much, and can be told again. Any other note can say something about the food. */
const UNIT = "(?:x|g|kg|mg|ml|l|oz|lbs?|(?:gram|kilo|ounce|pound|lit(?:er|re)|gallon|quart|pint|cup|can|carton|bag|bottle|jar|pack|packet|package|piece|bar|tub|roll|slice|box(?:e)?|bunch(?:e)?)s?|loaf|loaves|dozen)";
const AMOUNT = new RegExp(`^\\d[\\d.,/]*\\s?${UNIT}?$`, "i"), SOME = new RegExp(`(?<![\\p{L}\\p{N}]|\\bat\\s)(?:\\d[\\d.,/]*\\s?${UNIT}?|(?:an?|half an?|one|two|three|four|six|some)\\s${UNIT})(?![\\p{L}\\p{N}])`, "giu");
const amount = (note: unknown) => (typeof note === "string" && AMOUNT.test(note.trim()) ? note : null);
/** "I ticked it off for you." Not "The milk is for you.", which offers it. */
const FOR_YOU = /^(?!.*\b(?:is|are|it's)\b)(.*?)\s+for you(?=\W*$)/i;
/** The line "Whole milk" is "the milk" in the answer. */
const shorter = (name: string): string[] => { const words = name.split(",")[0].trim().split(/\s+/); return [name.trim(), ...words.map((_, i) => words.slice(i).join(" "))]; };
/** "Removed the milk and ticked off the eggs." tells what happened to lines, and offers nobody a food. Any other word in it gets the full check, and so does the text of a note. */
function withoutLineChanges(text: string, actions: readonly ActionLike[]): string {
  const said = changes(actions).flatMap((c) => [c.name, c.does === "note" ? amount(c.to) : c.to, amount(c.note), c.rename]).filter((n): n is string => typeof n === "string" && n.trim() !== "").flatMap(shorter);
  if (!said.length) return text;
  const items = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(said)].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(/(?<=[.!?])\s+/).filter((sentence) => {
    const rest = sentence.replace(/[\u2018\u2019]/g, "'").replace(OPENER, "").replace(items, " ").replace(SOME, " ").replace(/\bI have\b/g, "I").replace(/\bno longer\b/gi, " ").replace(FOR_YOU, "$1");
    return !(CHANGED.test(rest) || NO_LONGER.test(sentence)) || !(rest.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).every((word) => ONLY_THAT.has(word));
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
