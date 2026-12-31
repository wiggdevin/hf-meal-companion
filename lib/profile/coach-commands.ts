import { isBodyTrendCommand, isNutritionTrendCommand } from "@/lib/coach/chart-grammar";
import { FOOD_WORDS } from "@/lib/profile/taste-words";

const words = (s: string) => new Set(s.split(" "));
const NUMBER_WORDS = words("a an one two three four five six seven eight nine ten half some few couple");
const DAY = words("today yesterday tomorrow tonight last night this morning");
const VOLUME = words("ml milliliter milliliters millilitre millilitres l liter liters litre litres oz ounce ounces cup cups glass glasses bottle bottles can cans");
const MASS = words("kg kgs kilo kilos lb lbs pound pounds");
const TIME = words("min mins minute minutes hour hours hr hrs h");
const SLOTS = words("meal meals breakfast lunch dinner snack snacks everything all my the today tonight remaining rest of day");
const ENTRY_WORDS = words("g grams gram slice slices piece pieces bowl bowls and with of for breakfast lunch dinner snack grilled roasted baked fried steamed boiled scrambled poached raw cooked toasted smoked plain");
const SCHEDULE_WORDS = words("by later earlier back forward to until and");
const SUGGEST_WORDS = words("option options idea ideas suggestion suggestions more for from eats list favorites favourites that fits fit macros recipe recipes");
const CALENDAR = words("next this every each weekday weekdays weekend week weeks month months day days morning monday tuesday wednesday thursday friday saturday sunday mondays tuesdays wednesdays thursdays fridays as to my the on until starting from");
const LISTS = "(eats|avoid|favou?rites?|favored|favorite)";
const SECOND_CLAUSE = /[,;:!?]|\.(?!\d)|\b(because|after|since|so|when|while|but|though|although|unless|if|cause|cuz|coz|then i)\b/;
const isNumber = (t: string) => /^\d+(\.\d+)?$/.test(t) || /^\d+\/\d+$/.test(t) || NUMBER_WORDS.has(t);
const isFood = (t: string) => FOOD_WORDS.has(t) || FOOD_WORDS.has(t.replace(/e?s$/, "")) || FOOD_WORDS.has(t.replace(/ies$/, "y"));
const only = (s: string, ok: (t: string) => boolean) => {
  const ts = s.split(" ").filter(Boolean);
  return ts.length > 0 && ts.every(ok);
};
const foodName = (s: string) => {
  const ts = s.split(" ").filter(Boolean);
  return ts.length > 0 && ts.length <= 6 && isFood(ts[0]) && isFood(ts[ts.length - 1])
    && ts.every((t) => isFood(t) || t === "and" || t === "with");
};
const foodEntry = (s: string) => {
  const ts = s.split(" ").filter(Boolean);
  return ts.length > 0 && ts.length <= 12 && ts.some(isFood)
    && ts.every((t) => isFood(t) || isNumber(t) || t === "meal" || VOLUME.has(t) || MASS.has(t) || ENTRY_WORDS.has(t));
};
const FORMS: readonly ((m: string) => boolean)[] = [
  (m) => {
    const rest = m.replace(/^(?:i )?(?:drank|had|log|logged) /, "");
    const ts = rest.split(" ").filter(Boolean);
    return only(rest, (t) => isNumber(t) || VOLUME.has(t) || DAY.has(t) || ["of", "water", "then", "and"].includes(t))
      && (ts.includes("water") || ts.some((t) => VOLUME.has(t)));
  },
  (m) => /^(?:i )?weighed in(?: today)?$/.test(m)
    || /^(?:i weigh|i weighed|weighed|my weight is|log my weight(?: as)?) (\d+(?:\.\d+)?) ?(?:kg|kgs|kilos?|lbs?|pounds?)?(?: today| this morning| yesterday| last night)?$/.test(m)
    || /^\d+(?:\.\d+)? ?(?:kg|kgs|kilos?|lbs?|pounds?)(?: today| this morning| yesterday| last night)?$/.test(m),
  (m) => {
    const f = new RegExp(`^(?:please )?(?:add|put|remove|take|drop) (.+?)(?: back)? (?:to|on|onto|from|off) (?:(?:my|the) )?${LISTS}(?: list)?$`).exec(m);
    return f !== null && foodName(f[1]);
  },
  (m) => {
    if (m === "drop it") return true;
    const f = /^(?:please )?(?:avoid|unavoid) (.+)$/.exec(m);
    return f !== null && foodName(f[1]);
  },
  (m) => {
    const f = /^(?:can you |please )?(?:move|shift|push|bump|delay|pull) (.+)$/.exec(m);
    return f !== null && only(f[1], (t) => SLOTS.has(t) || TIME.has(t) || isNumber(t) || /^meal-\d$/.test(t) || DAY.has(t) || SCHEDULE_WORDS.has(t));
  },
  (m) => {
    const f = /^(?:make me|give me|suggest|show me|find)(?: (.+))?$/.exec(m);
    return f !== null && only(f[1] ?? "", (t) => isNumber(t) || SLOTS.has(t) || /^meal-\d$/.test(t) || isFood(t) || SUGGEST_WORDS.has(t));
  },
  (m) => {
    const f = /^(?:a|an|some) (.+?) that fits? my(?: remaining)? macros$/.exec(m);
    return f !== null && foodName(f[1]);
  },
  (m) => /^what should i (?:eat|have)(?: for (?:breakfast|lunch|dinner|a snack|snack|today|tonight|meal \d))?$/.test(m),
  (m) => /^set (?:my )?(?:kcal|calories|calorie target|protein)(?: target)? to \d+(?: ?(?:kcal|g|grams))?$/.test(m),
  (m) => /^i(?:'m| am) \d{2}(?: years old)?$/.test(m),
  (m) => /^show (?:me )?(?:my )?(?:weight|macros|calories|kcal)(?: trend| chart| this week| today)?$/.test(m),
  isNutritionTrendCommand,
  isBodyTrendCommand,
  (m) => {
    const f = /^(?:set|change|plan|make|put) (.+)$/.exec(m);
    return f !== null && /\b(breakfast|lunch|dinner|snack|meal)\b/.test(f[1])
      && foodEntry(f[1].split(" ").filter((t) => !CALENDAR.has(t.replace(/'s$/, ""))).join(" "));
  },
  (m) => /^how am i doing(?: this week| today)?$/.test(m)
    || /^how many (?:calories|kcal|grams of protein) (?:do i have left|have i had|are left)(?: today)?$/.test(m),
  (m) => {
    const f = /^(?:log|i had|i ate|had|ate) (.+)$/.exec(m);
    return f !== null && foodEntry(f[1]);
  },
];
// Only single-clause whole-message forms with known food/unit arguments may reach intent Jev.
export function isCoachCommand(normalized: string): boolean {
  const m = normalized.trim().replace(/[.?!]$/, "").trim()
    .replace(/^in \d+ ?(?:min|mins|minutes|hours?|h),? /, "")
    .replace(/([a-z]+), (?=([a-z]+))/g, (hit, a: string, b: string) => (isFood(a) && isFood(b) ? `${a} and ` : hit));
  return m.length > 0 && m.length <= 120 && !SECOND_CLAUSE.test(m) && FORMS.some((form) => form(m));
}
