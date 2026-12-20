/** Extracts a meal occasion word from free text and returns the remaining query. Pure. */
import type { Occasion } from "@/lib/meals/occasion";

export type MealWord = Exclude<Occasion, "other">;
type OccasionPhrase = { occasion: MealWord | null; rest: string };
type Span = readonly [number, number];

const MEAL_OF: Readonly<Record<string, MealWord>> = {
  breakfast: "breakfast", brunch: "breakfast",
  lunch: "lunch", lunchtime: "lunch",
  dinner: "dinner", dinnertime: "dinner", supper: "dinner", suppertime: "dinner", tonight: "dinner",
  snack: "snack", snacks: "snack", snacktime: "snack",
};

export const MEAL_WORDS: readonly string[] = Object.freeze(Object.keys(MEAL_OF));

const MEAL = `(?:${[...MEAL_WORDS].sort((a, b) => b.length - a.length).join("|")})`;
const DETERMINER = String.raw`(?:a|an|my|the|this|our|your|today'?s|tonight'?s|tomorrow'?s)`;
const WHEN = String.raw`(?:(?:late|mid)[- ]?(?:night|morning)|(?:post|pre)[- ]?workout|after[- ]?school|late|early|morning|afternoon|evening|midnight|weekday|weekend|work|school|second)`;
const LIKE = String.raw`(?:quick|easy|light|simple|healthy|hearty|big|small|large|fast|lazy|filling|proper|little|nice|good)`;
const SEP = String.raw`(?:\s*,\s*|\s+and\s+|\s+)`;
const MORE_MEALS = String.raw`(?:(?:\s*[,/&]\s*|\s+(?:and|or)\s+)${MEAL})*`;
const DAY = String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)days?`;
const TIME_WORD = String.raw`(?:today|tonight|tomorrow|tmrw|night|morning|afternoon|evening|later|now|soon|(?:this|next)\s+(?:morning|afternoon|evening|week(?:end)?|${DAY})|(?:on\s+)?${DAY})`;
const TIME_RUN = String.raw`${TIME_WORD}(?:\s+${TIME_WORD}){0,2}`;
const TAIL = String.raw`(?:\s+time)?(?<tail>\s+${TIME_RUN})?`;

const EXPLICIT = new RegExp(String.raw`(?<![\w-])(?:${TIME_RUN}\s+)?(?:for|at|as)\s+(?:${DETERMINER}\s+)?(?:(?:${WHEN}|${LIKE})${SEP}){0,3}(?<meal>${MEAL})${MORE_MEALS}${TAIL}(?![\w-])`, "gi");
const BARE = new RegExp(String.raw`(?<![\w-])(?:${TIME_RUN}\s+)?(?:${DETERMINER}\s+)?(?:${WHEN}\s+){0,2}(?<meal>${MEAL})${TAIL}(?![\w-])`, "gi");
const ANY = new RegExp(String.raw`(?<![\w-])(?<meal>${MEAL})(?!\w)`, "i");

const NOT_DISH = new Set([
  "idea", "ideas", "recipe", "recipes", "option", "options", "suggestion", "suggestions", "meal",
  "meals", "food", "foods", "dish", "dishes", "menu", "plan", "please", "pls", "thanks", "today",
  "tonight", "tomorrow", "yesterday", "now", "later", "soon", "again", "too", "also", "only",
  "just", "maybe", "instead", "then", "so", "this", "that", "these", "those", "which", "who",
  "with", "without", "under", "over", "in", "within", "less", "more", "at", "for", "as", "and",
  "or", "but", "nor", "no", "not", "using", "to", "on", "after", "before", "around", "about",
  "from", "of", "like", "by", "near", "into", "than", "via", "plus", "if", "when", "while",
  "because", "since", "until", "is", "are", "was", "be", "will", "would", "could", "should",
  "can", "i", "we", "you", "they", "it", "me", "us", "them", "my", "our", "your",
  "some", "any", "something", "anything", "every", "each", "here", "there", "ok", "okay",
]);

const FOLLOWER = /^\s+([\p{L}\p{N}][\p{L}\p{N}'’]*)/u;
const mealOf = (word: string): MealWord => MEAL_OF[word.toLowerCase()];
const inside = (s: Span, cuts: readonly Span[]) => cuts.some(([from, to]) => s[0] < to && s[1] > from);

function namesDish(text: string, end: number): boolean {
  if (text[end] === "-") return true;
  const next = FOLLOWER.exec(text.slice(end))?.[1]?.toLowerCase();
  return next !== undefined && !/^\d/.test(next) && !NOT_DISH.has(next);
}

function read(text: string, match: RegExpMatchArray): { span: Span; meal: MealWord; dish: boolean } {
  const at = match.index ?? 0;
  const span: Span = [at, at + match[0].length];
  return { span, meal: mealOf(match.groups?.meal ?? ""), dish: !match.groups?.tail && namesDish(text, span[1]) };
}

function without(text: string, cuts: readonly Span[]): string {
  let out = "";
  let at = 0;
  for (const [from, to] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (from < at) { at = Math.max(at, to); continue; }
    out += `${text.slice(at, from)} `;
    at = to;
  }
  return (out + text.slice(at)).replace(/\s+([,;:.!?])/g, "$1").replace(/([,;:])[,;:]+/g, "$1")
    .replace(/\s+/g, " ").replace(/^[\s,;:.!?&/-]+|[\s,;:.!?&/-]+$/g, "");
}

export function parseOccasionPhrase(text: string | null | undefined): OccasionPhrase {
  const source = text ?? "";
  const cuts: Span[] = [];
  let explicit: MealWord | null = null;
  for (const match of source.matchAll(EXPLICIT)) {
    const { span, meal, dish } = read(source, match);
    if (!dish) { explicit ??= meal; cuts.push(span); }
  }
  const bare = [...source.matchAll(BARE)]
    .map((m) => read(source, m))
    .filter(({ span, dish }) => !inside(span, cuts) && !dish);
  if (explicit) {
    cuts.push(...bare.filter((r) => r.meal === explicit).map((r) => r.span));
    return { occasion: explicit, rest: without(source, cuts) };
  }
  if (bare.length) return { occasion: bare[0].meal, rest: without(source, bare.map((r) => r.span)) };
  const dish = ANY.exec(source);
  return { occasion: dish ? mealOf(dish.groups?.meal ?? "") : null, rest: without(source, []) };
}
