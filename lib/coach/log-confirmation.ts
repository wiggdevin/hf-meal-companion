import type { EvidenceByName } from "@/lib/coach/policy";
import { isFoodOfEntry } from "@/lib/coach/food-evidence";
import { catalogFoodNames, foodNameKey } from "@/lib/coach/food-names";

export type LoggedConfirmationItem = { name: string; grams: number; foodRefId: string; slot?: string; at?: string; occasion?: string; verdict?: string };
const CLAUSE_WORD = /\b(?:then|try|have|eat|should|could|would|because|but|also|next|later)\b/i;
const aliases = (name: string) => (name.trim() && !/[!?;:]/.test(name) && !CLAUSE_WORD.test(name) ? catalogFoodNames(name).map(foodNameKey) : []);
function sameDestination(named: string | undefined, item: LoggedConfirmationItem): boolean {
  if (!named) return true;
  if (/^\d/.test(named)) return named === item.at;
  const key = named.toLowerCase().replace(/^a /, "").replace(/\s+/g, "");
  return key.startsWith("meal") ? key.replace(/^meal-?/, "meal-") === item.slot : item.slot === "snack" ? key === "snack" : key === item.occasion;
}
export const withoutLogConfirmations = (text: string, items: readonly LoggedConfirmationItem[], evidence: EvidenceByName, notices: readonly string[] = []) =>
  projectLogText(text, items, evidence, notices).advice;
function confirmation(sentence: string, items: readonly LoggedConfirmationItem[], evidence: EvidenceByName): number[] {
  const match = /^\s*(?:i(?:['’]ve| have)?\s+)?logged\s+(.+?)(?:\s+(?:for|as|at)\s+(breakfast|lunch|dinner|a snack|snack|meal[-\s]*[1-6]|[0-2]\d:[0-5]\d))?(?:\s+at\s+([0-2]\d:[0-5]\d))?[.!]?\s*$/i.exec(sentence);
  if (!match) return [];
  const used = new Set<number>();
  const ok = match[1].split(/\s+and\s+(?=\d+(?:\.\d+)?\s*(?:g|grams?)\b)/i).every((part) => {
    const p = /^(\d+(?:\.\d+)?)\s*(?:g|grams?)\s+(?:of\s+)?(.+)$/i.exec(part);
    if (!p) return false;
    const i = items.findIndex((item, idx) => !used.has(idx) && item.grams === Number(p[1]) && !!item.foodRefId
      && sameDestination(match[2], item) && sameDestination(match[3], item)
      && Object.entries(evidence).filter(([, e]) => isFoodOfEntry(e, item.foodRefId)).flatMap(([n]) => aliases(n)).includes(foodNameKey(p[2])));
    if (i < 0) return false;
    used.add(i); return true;
  });
  return ok ? [...used] : [];
}
function warning(sentence: string, item: LoggedConfirmationItem, evidence: EvidenceByName, notices: readonly string[]): boolean {
  if (item.verdict !== "blocked" || !notices.includes(`Off-plan: ${item.name}.`)) return false;
  const match = /^This (?:food )?is off-plan (?:as|because) it contains (.+?)[.!]?$/i.exec(sentence);
  if (!match || CLAUSE_WORD.test(match[1]) || /\b(?:recommend\w*|safe|allowed|healthy|compliant|for|breakfast|lunch|dinner|snack|meal)\b/i.test(match[1])) return false;
  const words = Object.entries(evidence).filter(([, e]) => e.foodRefId === item.foodRefId && !e.ambiguous)
    .flatMap(([name, e]) => [name, ...(e.allergenTags ?? [])]).flatMap((v) => foodNameKey(v).split(" "));
  const allowed = new Set([...words, "and", "or"]), tokens = foodNameKey(match[1]).split(" ");
  return tokens.length > 0 && tokens.every((t) => allowed.has(t));
}
export function projectLogText(text: string, items: readonly LoggedConfirmationItem[], evidence: EvidenceByName, notices: readonly string[] = []) {
  const display: string[] = [], advice: string[] = [], confirmed: LoggedConfirmationItem[] = [];
  let previous: number[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (previous.length === 1 && warning(sentence, items[previous[0]], evidence, notices)) { previous = []; continue; }
    previous = confirmation(sentence, items, evidence); display.push(sentence);
    if (previous.length) confirmed.push(...previous.map((i) => items[i])); else advice.push(sentence);
  }
  return { display: display.join(" "), advice: advice.join(" "), confirmed };
}
