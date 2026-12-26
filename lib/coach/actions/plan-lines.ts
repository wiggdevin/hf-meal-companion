// Reads the lines of a week plan: "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g".
// A line in another form is left out, with words: no meal gets a day, a place or an amount that nobody wrote.
import { dayLabel, slotName, type LeftOut } from "@/lib/coach/actions/copy";
import { foodName, MAX_ITEM_GRAMS } from "@/lib/coach/actions/fields";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { MEAL_SLOT_IDS, type MealSlotId } from "@/lib/coach/types";
import { shiftCalendarDate } from "@/lib/dates/range";

export const DAYS_AHEAD = 30, MAX_FOODS = 8;
export type AskedMeal = { date: string; slot: MealSlotId; title: string; items: { name: string; grams?: number }[] };
export const placeOf = (m: { date: string; slot: string }) => `${slotName(m.slot).replace("meal", "Meal")} on ${dayLabel(m.date)}`;
const UNREAD = "I could not read its foods in grams", WHICH = "I could not read which day and which meal it is for";

/* The foods. */
const G = "(?:g[mr]?|grams?)", MARK = /\d{4}-\d\d-\d\d|\bmeal[\s#-]*[1-6]\b/i;
/** A comma can stand in a name ("Rice, white, cooked"), so one ends a food only after its amount, or before the next one. */
const STATE = "(?:(?:un)?cooked|raw|dry|boiled|baked|grilled|roasted|steamed|drained|canned|frozen|fresh)\\b";
const NEXT_FOOD = new RegExp(`;|(?<=\\d\\s*(?:${G}(?:\\)|\\s*\\([^()]*\\)|[\\s,]+${STATE})?)?)(?:\\s*,(?!\\s*${STATE})|\\s+(?:[/+&]|and)\\s)|(?:,|\\s(?:[/+&]|and)\\s)(?=\\s*\\d+(?:\\.\\d+)?\\s*${G}\\s)`, "i");
const AMOUNT_LAST = new RegExp(`^(.+?)[\\s,–-]*\\s(\\d+(?:\\.\\d+)?)\\s*(${G})?$`, "i"), AMOUNT_FIRST = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${G})\\s+(?:of\\s+)?(.+)$`, "i");
/** "rice 200 g (cooked)" says more about the rice. "salmon 160 g (with satay)" can be another food. */
const STATE_LAST = new RegExp(`^(.+?)(\\s\\d+(?:\\.\\d+)?\\s*${G})[\\s,]+(${STATE})$`, "i");
/** "eggs 2 large (100 g)", "1 tbsp olive oil (14 g)" and "bread 60 g (2 slices)": the grams count, and the other amount goes. */
const MEASURE = "\\d+(?:[./]\\d+)?\\s+(?:extra\\s)?(?:large|medium|small|tbsp|tsp|tablespoons?|teaspoons?|slices?|cups?|pieces?|scoops?|cans?|handfuls?|servings?)\\b\\.?";
const MEASURE_FIRST = new RegExp(`^${MEASURE}\\s*(?:of\\s+)?`, "i"), MEASURE_LAST = new RegExp(`\\s${MEASURE}$`, "i"), GRAMS_FIRST = new RegExp(`(\\d\\s*${G})\\s+${MEASURE}$`, "i");
/** "chicken 180 with rice", "chicken 180/rice" and "olive oil 5 rice" are two foods with one amount too few. "90/10 beef" and "2% milk" are one food, and "Bowl 650 kcal" is a title. */
const TWO_FOODS = /\d\s*(?:g[mr]?|grams?)\b|(?<![\d/])\d{2,}(?:\s+(?!k?cal|min)|\s*[–-]\s*)[^\d\s]|\p{L}\s\d\s+\p{L}|\d(?:\s*[/+&•]\s*|\s+(?:with|and|plus)\s+)[^\d\s]/iu;
/** "Eggs 12" is a count: a small number without a unit is not grams. */
const FEWEST = 20;
/** "2 eggs", "peanut butter 1 tbsp" and "eggs 2" are foods that could not be read, and no titles. "One-pan meal 2" is one. */
const COUNTED = /^\W*\d+(?:[.,/]\d+)?\s+\p{L}|(?<!\bmeal\s)\d\s*$|\d\s*(?:kg|oz|ounces?|lbs?|ml|l|tbsp|tsp|(?:cup|slice|piece|scoop|can|handful|serving)s?)\b|\bx\s?\d/iu;

/* The days and the meals. */
const NR = "\\d\\d?(?:st|nd|rd|th)?", MONTH = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)(?:r?uary|ch|il|ust|ember|ober)?\\.?", WEEKDAY = "(?:mon|tues?|wed(?:s|nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun(?![\\s-]dried))(?:day)?";
const DAY = `(?:${WEEKDAY}|${MONTH}\\s${NR}|${NR}\\s${MONTH})\\b`, MEAL = "(?:breakfast|lunch|dinner|supper|snack|\\d\\d?(?::\\d\\d)+(?:\\s?[ap]m)?)\\b";
/** Without a date of its own, a meal with one of these can be on another day than the meal before it. */
const OTHER_DAY = `(?:${DAY}|(?:today|tomorrow|tonight|daily|next\\sday|(?:every|each)\\s(?:day|night)|day\\s\\d\\d?)\\b)`;
const ANY_DAY = new RegExp(`\\b${OTHER_DAY}`, "i");
const LABEL = `(?:${OTHER_DAY}|${MEAL}|(?:on|for|from|at|(?:rest|training)\\sday)\\b)`, BETWEEN = `(?:${LABEL}|(?:to|thru|through|until|till|and)\\b|[\\s()[\\].,;/&+>~→…–—-])`;
/** "protein 45 g" is a number about the meal, and "Wed 30" a day. */
const NO_FOOD = new RegExp(`^(?:protein|carbs?|carbohydrates?|fat|fib(?:er|re)|energy|k?cal(?:ories)?|${LABEL})$`, "i");
const DATE = "\\d{4}-\\d\\d-\\d\\d(?:T\\d\\d(?::\\d\\d)+)?(?!\\d)", SLOT = "meal[\\s#-]*[1-6]\\b";
const TOKEN = new RegExp(`(?<date>${DATE})|(?<slot>${SLOT})|(?<bar>[|:])|${BETWEEN}`, "iy"), LABELS = new RegExp(LABEL, "gi");
/** "meal-4 + tomorrow", "breakfast and meal-4" and a title like "Chili (also Wed)" mean one more day or meal than the numbers say. */
const JOIN = "(?:[+&/]|\\b(?:and|also|plus))\\s*(?:(?:on|for)\\s+)?", MEAL_WORD = "\\b(?:breakfast|lunch|dinner|supper|snack)\\b";
const ONE_MORE = new RegExp(`${JOIN}(?:${OTHER_DAY}|${MEAL})(?![\\s(),:]*${DATE})|${MEAL_WORD}[\\s)]*(?:[+&/]|and\\b)[\\s(]*${SLOT}`, "i"), ALSO_ON = new RegExp(`${JOIN}(?:as\\s+)?(?:${OTHER_DAY}|${DATE}|${MEAL})|\\brepeat\\b`, "i");
const mealWords = (said: string) => new Set(said.toLowerCase().match(new RegExp(MEAL_WORD, "g"))).size;
/** A cell of a table with the date, the meal or a label, and nothing else. */
const PLACE_CELL = new RegExp(`^(?:${DATE}|${SLOT}|${BETWEEN})*(?=[|:]|$)`, "i"), LABEL_CELL = new RegExp(`^(?:${BETWEEN})*(?=[|:]|$)`, "i");
/** A meal on the same line starts after an amount: "eggs 100 g; meal-4 | Chili". "beef 150 g for 2026-12-28 meal-4" and "150 g from meal-2" are about the meal before it. */
const NEXT_MEAL = new RegExp(`((?:\\d\\s*${G}|\\d{3})\\)?)(?:\\s*[;|.]\\s*|[\\s,]+(?![\\s,]*(?:on|for|from|at|to|and)\\b))(?=(?:${DATE}|${BETWEEN})*${SLOT})`, "gi");
/** "Every day from 2026-12-28" has no end, and "every other day", "weekdays only" or "not on Friday" are not all of the days. */
const NO_END = /\b(?:every|each|daily|from)\b/i, NOT_ALL = /\b(?:every|except|without|only|skip|not|but|other|alternat\w*|week(?:day|end)s?|\d+\s?(?:x|times))\b/i, SOME_DAY = /\b(?:day|week|month|later|next|after|eve)\b/i;
/** A line above the meals that is no meal itself. */
const HEADING = new RegExp(`^(?:week(?:\\s(?:of|\\d\\d?))?\\b(?:${DATE}|${BETWEEN})*:?|date\\b\\D*|[^|;\\d]*:)$`, "i");

type Kind = "date" | "slot";
type Head = { groups: { kind: Kind; values: string[] }[]; clear: boolean; said: string; rest: string };
const isDate = (date: string) => { const at = Date.parse(`${date}T12:00:00Z`); return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === date; };
function upTo(first: string, end: string, kind: Kind): string[] {
  if (kind === "slot") return MEAL_SLOT_IDS.filter((s) => s > first && s <= end);
  if (!isDate(first)) return [];
  const days = Array.from({ length: DAYS_AHEAD }, (_, i) => shiftCalendarDate(first, i + 1));
  return days.slice(0, days.indexOf(end) + 1);
}
/** What joins two dates or two meals: "to" fills what is between them, and a comma does not. */
function signOf(gap: string): "range" | "list" | "slash" | "none" | null {
  const bare = gap.replace(LABELS, " "), sign = bare.replace(/[\s()[\],|:]+/g, "").toLowerCase();
  return /^(?:[–—~→…-]|-+>|\.{2,}|to|thru|through|until|till)$/.test(sign) ? "range" : sign === "/" ? "slash" : /^(?:[;&+]|and)$/.test(sign) ? "list" : sign && sign !== "." ? null : bare.includes(",") ? "list" : "none";
}
/** False: nobody knows which days and meals are meant. */
function addMark({ groups }: Head, kind: Kind, value: string, gap: string): boolean {
  const last = groups.at(-1), sign = signOf(gap), known = groups.length <= 2 && groups.some((g) => g.kind === kind && g.values.length === 1 && g.values[0] === value);
  if (!last || sign === null) { groups.push({ kind, values: [value] }); return sign !== null; }
  // "2026-12-28 | meal-4 | Meal 4: Chili" says the meal twice. So can the date, when no other meal comes after it.
  if (known && (last.kind === kind || sign !== "list")) return true;
  if (last.kind !== kind) {
    const nextPair = groups.length % 2 === 0;
    groups.push({ kind, values: [value] });
    return nextPair ? sign === "list" : sign !== "range" || !/[a-z]{2}/i.test(gap.replace(LABELS, ""));
  }
  const between = upTo(last.values.at(-1)!, value, kind), more = sign === "range" || (sign === "slash" && kind === "date") ? between : sign === "none" ? [] : [value];
  last.values = [...new Set([...last.values, ...more])];
  // "2026-12-28/2026-12-31" can be two days or four.
  return more.length > 0 && !(sign === "slash" && more.length > 1);
}
/** The dates and the meals at the start of a line, with nothing but labels between them. */
function readHead(line: string): Head {
  const head: Head = { groups: [], clear: true, said: "", rest: line }; let at = 0, end = 0, mark = 0;
  for (;;) {
    TOKEN.lastIndex = at; const found = TOKEN.exec(line); if (!found) break;
    const { date, slot, bar } = found.groups!, next = at + found[0].length;
    if (bar) {
      const cell = line.slice(next), whole = head.groups.length > 1, labels = whole && LABEL_CELL.exec(cell)?.[0];
      end = at;
      // "| Dinner | Chili | beef 150 g" has a label before its title, and in "| Dinner | beef 150 g" it is the title.
      if (bar === "|" && (!PLACE_CELL.test(cell) || (labels && !/^:|^\|.*\|/.test(cell.slice(labels.length))))) break;
    } else if (date || slot) {
      const kind = date ? "date" : "slot", value = date ? date.slice(0, 10) : `meal-${slot.slice(-1)}`;
      if (!addMark(head, kind, value, line.slice(mark, at))) head.clear = false;
      end = mark = next;
    }
    at = next;
  }
  if (at === line.length) end = at;
  return { ...head, said: line.slice(0, end), rest: line.slice(end), clear: head.clear && !/^[^\w|:]*(?:to|thru|through|until|till|and|or|but|not|except)\b/i.test(line.slice(mark)) && !/^\s*[;,&+/]/.test(line.slice(end)) };
}
/** "Wed" or "Mar 10" beside 2026-12-28 is another day, and "on Friday" after two dates says that not all days are meant. */
const NEAR = new RegExp(`(?:(${DATE})[\\s(,]*)?(${DAY}(?:[\\s,(]*${DAY})*)(?=[\\s),:]*(${DATE})|)`, "gi");
const daysAgree = (said: string, dates: string[]) => [...said.matchAll(NEAR)].every(([, before, words, after]) =>
  (dates.length > 1 ? [before, after].filter(Boolean).map((d) => d.slice(0, 10)) : dates).some((date) => words.match(new RegExp(DAY, "gi"))!.every((day) => {
    const nr = /\d+/.exec(day)?.[0], name = day.replace(/\d+(?:st|nd|rd|th)?/i, "").trim().slice(0, 3).toLowerCase();
    return dayLabel(date).toLowerCase().split(", ").includes(nr ? `${name} ${Number(nr)}` : name);
  })));

/** "tomorrow beef 150 g" and "beef 150 - 200 g" */
const DAY_FIRST = new RegExp(`^\\W*${OTHER_DAY}`, "i"), BETWEEN_TWO = /\d\s*[–—-]\s*\d+(?:\.\d+)?\s*g/i;
/** A guess can be far off, so every food needs its grams. */
function readFood(text: string): { name: string; grams: number } | null {
  if (/:\s*\p{L}|\s[–—-]\s+\p{L}|^\W*\d+\s?x\s/u.test(text) || BETWEEN_TWO.test(text) || DAY_FIRST.test(text)) return null;
  const said = text.replace(/[()=:~≈]/g, " ").replace(/[.\s]+$/, "").trim().replace(STATE_LAST, "$1 $3$2").replace(GRAMS_FIRST, "$1"), last = AMOUNT_LAST.exec(said), first = last ? null : AMOUNT_FIRST.exec(said);
  const [full, amount, unit] = last ? [last[1], last[2], last[3]] : first ? [first[3], first[1], first[2]] : ["", "0"], count = Number(amount), name = (unit ? full.trim().replace(MEASURE_FIRST, "").replace(MEASURE_LAST, "") : full).trim();
  return foodName.safeParse(name).success && !TWO_FOODS.test(name) && !NO_FOOD.test(name) && count > 0 && count <= MAX_ITEM_GRAMS && (unit || count >= FEWEST) ? { name, grams: count } : null;
}
const trimmed = (c: string) => c.replace(/^[\s,;:.–-]+|[\s,;:/+&–-]+$/g, "");
type Body = { beside: string; named: string | null; foods: Pick<AskedMeal, "title" | "items"> | null; marks: boolean };
function readBody(text: string): Body {
  // "| 650 kcal" at the end is about the meal. The card counts it from the foods.
  const rest = text.replace(/[\s|;,(]*[~≈]?\d[\d.,]*\s*kcal\)?\s*$/i, "");
  // "Oats: oats 60 g" has its title before the colon.
  const beside = trimmed(/^[^|:]*/.exec(rest)![0]), [head, ...more] = rest.replace(/^[\s|:]+/, "").replace(/^([^\d:;,|]+):(?=\s*\p{L})/u, "$1|").split("|");
  const cells = [head, ...more].map(trimmed).filter(Boolean), foodsIn = (c: string) => c.split(NEXT_FOOD).map((f) => f.trim()).filter(Boolean).map(readFood);
  // What comes first is the title, but never a food: the food rules do not read a title.
  const named = cells.length > 1 && !COUNTED.test(cells[0].replace(MARK, "")) && !TWO_FOODS.test(cells[0].replace(MARK, "")), items = foodsIn(cells.slice(named ? 1 : 0).join(";")), read = items.filter((i) => i !== null);
  // "Chicken bowl 650 | chicken 180; rice 200" and "Pasta 650 | pasta 180": nobody knows what the first number is.
  const unclear = !named && /\d$/.test(cells[0] ?? "") && cells.slice(1).some((c) => foodsIn(c).length > 1), once = new Set(read.map((i) => i.name.toLowerCase()));
  const title = (named && sanitizeMealTitle(cells[0])) || deriveMealTitle(read), good = !unclear && once.size === read.length && read.length > 0 && read.length === items.length && read.length <= MAX_FOODS && title;
  // A title can name another meal ("Chili (as on 2026-12-28)"). Beside the date, or between the foods, nobody knows what it is.
  return { beside, named: named ? cells[0] : null, foods: good ? { title, items: read } : null, marks: MARK.test(beside) || cells.slice(named ? 1 : 0).some((c) => MARK.test(c)) };
}

type Line = { parts: string[]; broken?: true };
const HAS_AMOUNT = new RegExp(`\\d\\s*(?:${G}\\b|[;,|]|$)`, "i"), ANOTHER_PLACE = new RegExp(`^(?:${OTHER_DAY}|(?:${BETWEEN})*(?:[|:]|$))`, "i");
/** The lines of the text, each with the foods that stand on the lines below it. */
function linesOf(text: string): Line[] {
  const lines: Line[] = []; let open = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[*_`#]+/g, " ").replace(/^[\s|•–—-]+/, "").replace(/^\d\d?[.)]\s+/, "").replace(/[\s|]+$/, ""), before = lines.at(-1);
    if (!/[\p{L}\d]/u.test(line)) continue;
    if (MARK.test(line)) {
      const parts = line.replace(NEXT_MEAL, "$1\n").split("\n"), head = readHead(parts.at(-1)!);
      lines.push({ parts }); open = head.groups.length > 0 && (!HAS_AMOUNT.test(head.rest) || /[;,+&]$/.test(line));
    } else if (before && open && !ANOTHER_PLACE.test(line)) before.parts.push(`${before.parts.pop()} | ${line}`);
    // More foods below a meal that has its foods: they can be of this meal or of another one.
    else if (before && HAS_AMOUNT.test(line) && !ANOTHER_PLACE.test(line)) before.broken = true;
    else { lines.push({ parts: [line] }); open = false; }
  }
  return lines;
}

/** More meals of one date can follow it, on the same line or on the next ones. */
export function readMeals(text: string): (AskedMeal | LeftOut)[] {
  const out: (AskedMeal | LeftOut)[] = [];
  // The dates of the line before, for a meal without a date. `unused`: they stand alone. `lost`: the text began in a form that is not known.
  let dates: string[] = [], unused = false, first = true, lost = false;
  const which = (said: string[]) => { const days = [...new Set(said)].filter(isDate); out.push(...(days.length ? days.map((d) => `a meal on ${dayLabel(d)}`) : ["one meal"]).map((place) => ({ place, why: WHICH }))); };
  const close = () => { if (unused) which(dates); unused = false; };
  for (const { parts, broken } of linesOf(text)) {
    let unknown = false;
    for (const [i, part] of parts.entries()) {
      const head = readHead(part), { groups, said, rest } = head, all = part.match(new RegExp(DATE, "gi"))?.map((d) => d.slice(0, 10)) ?? [];
      if (!groups.length) {
        close(); dates = []; if (HEADING.test(part) && !broken) continue;
        which(all); unknown = true; lost ||= first && HAS_AMOUNT.test(part); continue;
      }
      const body = readBody(rest), own = groups.filter((g) => g.kind === "date").flatMap((g) => g.values), alone = groups.length === 1;
      const slots = groups.filter((g) => g.kind === "slot").flatMap((g) => g.values).length, more = ONE_MORE.test(said.replace(/^\W*(?:and|also|plus)\b/i, "")) || mealWords(said) > Math.max(slots, 1) || ALSO_ON.test(body.named ?? "");
      const clear = head.clear && !more && !lost && !unknown && !body.marks && own.every(isDate) && (alone || groups.length % 2 === 0) && (!own.length || daysAgree(said, own)) && !(own.length === 1 && NO_END.test(said)) && !NOT_ALL.test(body.beside);
      // Without its own date, a meal takes the one before it only when no word can mean another day.
      const takes = clear && alone && !own.length && dates.length > 0 && !ANY_DAY.test(part) && !(body.named && (/\p{L}/u.test(body.beside) || SOME_DAY.test(body.named)));
      // The dates stand below or behind their meals, so the next date is not of the next meal.
      if (!own.length && !dates.length) { unknown = true; lost ||= first; }
      first = false; unused &&= !takes && !own.some((d) => dates.includes(d)); close();
      if (clear && alone && own.length && !/[\p{L}\d]/u.test(rest)) { dates = own; unused = true; continue; }
      const pairs = takes ? [[dates, groups[0].values]] : clear && !alone ? groups.flatMap((g, at) => (at % 2 ? [] : [g.kind === "date" ? [g.values, groups[at + 1].values] : [groups[at + 1].values, g.values]])) : [];
      const places = pairs.flatMap(([days, slots]) => days.flatMap((date) => slots.map((slot) => ({ date, slot: slot as MealSlotId }))));
      if (!places.length || (places.length > 1 && body.named && (NOT_ALL.test(body.named) || ANY_DAY.test(body.named)))) { dates = []; which(all); continue; }
      const foods = broken && i === parts.length - 1 ? null : body.foods;
      out.push(...places.map((place) => (foods ? { ...place, ...foods } : { place: placeOf(place), why: UNREAD })));
      dates = foods && groups.length <= 2 ? pairs[0][0] : [];
    }
  }
  close();
  return out;
}
