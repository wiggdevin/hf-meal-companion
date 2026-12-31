import { LIST_MARK_KINDS } from "@/lib/coach/actions/food-lists";

const LIST = "(?:your|the)\\s+(?:favou?red|favou?rites|eats|avoid)(?:\\s+list)?";
const CONFIRMATION = new RegExp(`^\\W*(?:(?:done|got it|sure|okay|ok|all set)\\W+)?(?:i(?:'ve|’ve| have|'m|’m| am)?\\s+)?(?:just\\s+)?(?:now\\s+)?(?:added|adding|put|putting|marked|marking|moved|moving|removed|removing|took|taking|taken)\\s+(?:(?:and|&|,|both|also|back)\\s*)*(?:on|to|onto|from|off|off of|back on|back to)\\s+${LIST}(?:\\s+and\\s+removed\\s+(?:it|them)\\s+from\\s+${LIST})?\\W*$`, "i");
const STATE = new RegExp(`^\\W*(?:(?:and|&|,|both)\\s*)*(?:is|are)\\s+(?:now\\s+)?(?:back\\s+)?(?:on|off)\\s+(?:of\\s+)?${LIST}(?:\\s+now)?\\W*$`, "i");
const NO_LONGER = new RegExp(`^\\W*(?:is|are)\\s+(?:now\\s+)?no\\s+longer\\s+(?:favou?red|on\\s+${LIST})\\W*$`, "i");
/** A food that leaves Avoid waits for a tap, and the prompt asks for these words: "Paella is ready to come off your Avoid list." */
const READY = new RegExp(`^\\W*(?:(?:and|&|,|both)\\s*)*(?:is|are)\\s+(?:now\\s+)?ready\\s+to\\s+(?:(?:come|go|be\\s+taken)\\s+off|be\\s+removed\\s+from|leave)\\s+(?:of\\s+)?${LIST}\\W*$`, "i");
const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type ActionLike = { kind: string; name?: unknown };

export const claimsListMark = (text: string, ignoreResolvedPronouns = false) => text.split(/(?<=[.!?])\s+/).some((sentence) => {
  const active = /^(.*?\b(?:added|adding|put|putting|marked|marking|moved|moving|removed|removing|took|taking|taken)\s+)(.+?)(\s+(?:on|to|onto|from|off|off of|back on|back to)\s+(?:your|the)\b.*)$/i.exec(sentence);
  const ignored = (name: string) => ignoreResolvedPronouns && /^(?:it|them)$/i.test(name.trim());
  if (active && !ignored(active[2]) && CONFIRMATION.test(active[1] + active[3])) return true;
  const state = /^(.+?)(\s+(?:is|are)\b.*)$/i.exec(sentence);
  return state !== null && !ignored(state[1]) && (STATE.test(state[2].trim()) || NO_LONGER.test(state[2].trim()));
});
export function listMarkNames(actions: readonly ActionLike[]): string[] {
  const names = actions.flatMap((a) => ((LIST_MARK_KINDS as readonly string[]).includes(a.kind) && typeof a.name === "string" ? [a.name.split(",")[0]] : []))
    .map((n) => n.trim().replace(/\s+/g, " ")).filter((n) => n !== "" && !/[.!?;:\d]/.test(n) && n.split(" ").length <= 4);
  return [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
}
export function withoutListMarkConfirmations(text: string, actions: readonly ActionLike[], onMismatch?: () => void): string {
  const names = listMarkNames(actions).sort((a, b) => b.length - a.length);
  if (names.length === 0) return text;
  const items = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(/(?<=[.!?])\s+/).filter((sentence) => {
    if (!items.test(sentence)) return true;
    items.lastIndex = 0; const rest = sentence.replace(items, " ").replace(/\s+/g, " ").trim();
    if (!(CONFIRMATION.test(rest) || STATE.test(rest) || NO_LONGER.test(rest) || READY.test(rest))) return true;
    const primary = rest.split(/\band removed\b/i)[0], target = /\bavoid\b/i.test(primary) ? "avoid" : "eats";
    const op = /\b(?:removed|removing|took|taking|taken|off|leave|no longer)\b/i.test(primary) ? "remove_from" : "add_to";
    const mirror = /\band removed\b(.+)$/i.exec(rest), mirrorValid = !mirror || (op === "add_to" && (/\bavoid\b/i.test(mirror[1]) ? "avoid" : "eats") !== target);
    const matching = new Set(listMarkNames(actions.filter((a) => a.kind === `${op}_${target}`)).map((n) => n.toLowerCase()));
    items.lastIndex = 0;
    const matches = mirrorValid && Array.from(sentence.matchAll(items), (m) => m[0].toLowerCase()).every((n) => matching.has(n));
    if (!matches) onMismatch?.();
    return !matches;
  }).join(" ");
}
export function hasMismatchedListConfirmation(text: string, actions: readonly ActionLike[]): boolean {
  let mismatch = false;
  withoutListMarkConfirmations(text, actions, () => { mismatch = true; });
  return mismatch;
}
export function withoutListMarkMirrors<T extends { name: string }>(suggestions: readonly T[], actions: readonly ActionLike[]): T[] {
  const marked = new Set(listMarkNames(actions).map((n) => n.toLowerCase()));
  return marked.size === 0 ? [...suggestions] : suggestions.filter((c) => !marked.has(c.name.trim().toLowerCase()));
}
