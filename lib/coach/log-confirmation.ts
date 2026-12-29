import type { EvidenceByName } from "@/lib/coach/policy";
import { isFoodOfEntry } from "@/lib/coach/food-evidence";
import { catalogFoodNames, foodNameKey } from "@/lib/coach/food-names";
import type { LogAction } from "@/lib/coach/own-food";
import { plainAnswer, PREPARED } from "@/lib/coach/plain-answer";

export type LoggedConfirmationItem = { name: string; grams: number; foodRefId: string; slot?: string; at?: string; occasion?: string; verdict?: string; title?: string };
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
const PLAIN = new Set(("a an and of the some your usual typical regular small medium large big one half bowl cup glass plate mug jar serving portion with plus made from "
  + "including about around roughly approximately for as at it that in to eaten kcal calories g gram grams homemade so assuming using").split(" "));
/**
 * "Logged overnight oats with 50 g oats and 150 g milk at 09:00": a dish by its title, or an amount in words. Each other word, amount, time and
 * meal has to be that of the log. `title` is there when the title says more than the foods in the log: that is still to be checked.
 */
function dishConfirmation(sentence: string, items: readonly LoggedConfirmationItem[], evidence: EvidenceByName): { log: number[]; title?: string } {
  const said = /^\s*(?:(?:great|okay|ok|sure|done|got it|yes)[,.!:]*\s+)?(?:i(?:['’]ve| have)?\s+)?logged\s+(.+?)[.!]?\s*$/i.exec(sentence)?.[1], wordsOf = (names: string[]) => new Set(names.flatMap((name) => foodNameKey(name).split(" ")));
  for (const { title, slot, at } of said ? items : []) {
    const log = items.flatMap((item, i) => item.title === title && item.slot === slot && item.at === at ? [i] : []), foods = log.map((i) => items[i]);
    const all = foods.reduce((sum, food) => sum + food.grams, 0), called = wordsOf([title ?? ""]);
    const namesOf = (food: LoggedConfirmationItem) => [food.name, ...Object.keys(evidence).filter((name) => isFoodOfEntry(evidence[name], food.foodRefId))];
    const wordsIn = (food: LoggedConfirmationItem) => wordsOf(namesOf(food)), held = new Set(foods.flatMap((food) => [...wordsIn(food)]));
    // The amount is that of the food that it stands before, or that of the whole dish.
    const amountOf = (grams: number, after: string) => {
      const next = foodNameKey(after).split(" ").filter((word) => word && !PLAIN.has(word)), whole = next.some((word) => called.has(word) && !held.has(word)), these = whole ? [] : foods.filter((food) => next.some((word) => wordsIn(food).has(word)));
      return these.length ? these.some((food) => food.grams === grams) : grams === all;
    };
    let same = title !== undefined && foods.every((food) => food.foodRefId);
    const rest = said!.replace(/\b(?:breakfast|lunch|dinner|a snack|snack|meal[-\s]*[1-6]|[0-2]\d:[0-5]\d)\b/gi, (when) => { same &&= sameDestination(when, foods[0]); return " "; })
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:kcal|calories)\b/gi, " ")
      .replace(/\b(\d+(?:\.\d+)?)\s*(?:g|grams?)\b(?=((?:\s+[a-z'-]+){0,4}))/gi, (_, grams, after) => { same &&= amountOf(Number(grams), after); return " "; });
    const left = foodNameKey(rest).split(" ").filter((word) => word && !PLAIN.has(word)), more = left.filter((word) => !held.has(word));
    const titled = [...called].every((word) => left.includes(word));
    same &&= left.every((word) => !held.has(word) || (titled && called.has(word) && [...called].some((own) => !held.has(own))) || foods.some((food) => namesOf(food).some((name) => {
      const parts = [...wordsOf([name])];
      return parts.includes(word) && parts.every((part) => left.includes(part) || PLAIN.has(part) || PREPARED.has(part));
    })));
    if (same && left.length > 0 && more.every((word) => called.has(word))) return { log, ...(more.length ? { title } : {}) };
  }
  return { log: [] };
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
/** A food has a mark of the food rules when its log brought a line that says so. */
export const marked = (names: readonly string[], notices: readonly string[]) =>
  notices.filter((n) => names.some((name) => n === `Off-plan: ${name}.` || n.startsWith(`Not verified: ${name} (`)));
/** `ours` holds the app's own lines: they stay as they are. */
export function projectLogText(text: string, items: readonly LoggedConfirmationItem[], evidence: EvidenceByName, notices: readonly string[] = [], ours = "") {
  const display: string[] = [], advice: string[] = [], sure: string[] = [], confirmed: LoggedConfirmationItem[] = [], logged = new Set<number>(), other: string[] = [];
  let previous: number[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (previous.length === 1 && warning(sentence, items[previous[0]], evidence, notices)) { previous = []; continue; }
    previous = confirmation(sentence, items, evidence); display.push(sentence);
    const dish = previous.length ? null : dishConfirmation(sentence, items, evidence);
    if (previous.length || dish?.log.length) { sure.push(sentence); for (const i of dish?.log ?? previous) logged.add(i); } else other.push(sentence);
    if (previous.length) confirmed.push(...previous.map((i) => items[i])); else if (!dish?.log.length) advice.push(sentence); else if (dish.title) advice.push(`${dish.title}.`);
  }
  // "Logged milk. All clear." says it of the milk. So each sentence beside a confirmation that is not filler, has no plain form and does not name
  // the logged foods is judged. When a food has a mark, the sentence is left out and the log stays. Else the names are checked with it.
  const of = [...logged].map((i) => items[i]), names = of.map((item) => item.name), judges = (s: string) => !/^(?:great|done|got it|thanks)?[.!]*$/i.test(s) && !ours.includes(s)
    && !names.every((name) => ` ${foodNameKey(s)} `.includes(` ${foodNameKey(name)} `)) && !plainAnswer(s, [], names, [{ items: of } as unknown as LogAction], []);
  const judged = names.length ? other.filter((s) => judges(s.trim())) : [], held = judged.length > 0 && marked(names, notices).length > 0;
  if (judged.length && !held) advice.push(...names.map((name) => `${name}.`));
  return { display: display.filter((s) => !held || !judged.includes(s)).join(" "), advice: advice.join(" "), confirmed, /** The sentences that match the log. */ sure, /** A sentence was left out of `display`. */ held };
}
