/**
 * Low FODMAP, read from the words of an answer. A lookup judges one phrase at a time, six at most: it takes the "apple" of an "Apple Watch" for the fruit
 * and never reaches the shallots at the end. The other choices have a rule on the account, which the lookups of the answer check.
 */
import { readText } from "@/lib/coach/card-words";
import { dietChoiceFinding } from "@/lib/policy/diet-choices";

export type OffDiet = { name: string; reason: string };

/** Why low FODMAP leaves a name out, or `null`. The name is read as a list too: "cocoa with black beans" is not only the cocoa. */
export function highFodmapName(name: string): string | null {
  const reason = dietChoiceFinding(["low_fodmap"], { foodName: name })?.reason;
  const listed = reason ? null : dietChoiceFinding(["low_fodmap"], { foodName: null, ingredientsText: name })?.reason;
  // The fruits are complete by the name, and only there "tomatoes, cherry" is one food.
  return reason ?? (listed?.startsWith("category:") ? listed : null);
}

const EATING = "(?:eat|eating|try|trying|blend|blending|chop|chopped|pit|pitted|soak|soaked|stuff|stuffed|roll|mash|mix|swap|use|skip|slice|snack on|snacking on|bring|pack|grab|dried|fresh|medjool)";
const EATEN = EATING.replace(")", "|have|having|had|add|adding)"), BEFORE = "(?:(?:a|an|another|one|two|the|these|those|your|pitted|fresh) )*";
/** "The dates are set" and "These dates have no meals" are days; "the dates are sweet", "have 18 g" (read as "have g") and "in the blender" are the fruit. */
const ABOUT_FOOD = "are (?:very |quite |really |so )?(?:an?|dried|full|high|low|packed|rich|ripe|soft|sticky|sweet)|have (?:g|about|around|fiber|fibre|less|lots|more|natural|plenty|sugar)|(?:in|into|on|to) (?:an?|the|your) (?:blender|bowl|food|freezer|fridge|mix|mixer|oatmeal|oats|oven|pan|pot|processor|shake|smoothie|yogurt)";
const words = (...ways: string[]) => new RegExp(ways.join("|"), "g");
/** Said about a phone, a day or a training, and not a food. */
const NOT_A_FOOD: readonly RegExp[] = [
  words("\\bapple(?:'s)? (?:account|app|calendar|devices?|fitness|health|id|maps|music|pay|phone|podcasts|store|tv|wallet|watch(?:es)?)\\b", "(?<=\\b(?:close|closed|closing|fill|filled) (?:all )?(?:the|your) )apple rings\\b", "\\bapple rings (?=(?:are )?(?:closed|full)\\b)"),
  words(`(?<!\\b${EATEN} ${BEFORE})\\bdate\\b(?! (?:balls?|bars?|bites?|cake|energy|loaf|paste|pudding|squares?|sugar|syrup|has g)\\b)`,
    "\\bdate (?=(?:night|for (?:the|your) (?:event|goal|plan|race|trip)|to (?:the|your) (?:calendar|log|plan)|in (?:january|february|march|april|may|june|july|august|september|october|november|december|(?:the|your) calendar)|if (?:it|that) does not (?:fit|suit|work))\\b)"),
  words("\\b(?:both|calendar|due|end|exact|new|other|race|session|start|training|travel|trip|what|which) dates\\b", "\\bdates and times\\b",
    `(?<!\\b${EATEN} ${BEFORE})\\b(?:the|these|those|your) dates\\b(?! (?:add|bring|contain|give|keep|make|sweeten|taste|with|${ABOUT_FOOD})\\b)`,
    `(?<!\\b${EATING} ${BEFORE})\\bdates (?=(?:are you|did you|do you|for (?:the|your) (?:plan|race|trip)|of (?:the|your)|on (?:the|your) calendar)\\b)`,
    "\\bdates work(?= for you\\b|$)"),
  // A ramp and a pulse are plants on a list, and a pace and a heartbeat in a sentence.
  words("(?<!\\b(?:chopped|fresh|grilled|pickled|sauteed|wild) )\\bramps?\\b"),
  words("\\bpulse\\b", "\\b(?:glute|lunge|mini|plank|quick|raise|short|slow|small|squat) pulses\\b", "\\bpulses (?=(?:at the (?:bottom|end|top)|for (?:each|minutes?|reps?|seconds?|the last))\\b)"),
  words("\\bthe cherry on (?:the cake|top)\\b", "\\bcherry pick(?:ed|ing|s)?\\b", "\\bspill(?:ed|ing)? the beans\\b"),
];

/** The high FODMAP foods that a text names, each with the shortest words that name it. */
export function highFodmapIn(text: string): OffDiet[] {
  const clauses = text.split(/\n+/).flatMap((line) => readText(line).clauses)
    .flatMap((clause) => NOT_A_FOOD.reduce((left, words) => left.replace(words, "|"), clause).split("|"));
  const found = clauses.flatMap((clause) => {
    const tokens = clause.trim().split(" "), read = (at: number, through: number) => highFodmapName(tokens.slice(Math.max(0, at), through).join(" "));
    const named = [1, 2, 3].flatMap((words) => tokens.slice(words - 1).flatMap((_, at) => {
      const through = at + words, reason = read(at, through);
      if (!reason) return [];
      // The words beside it can make it another food: "green beans", "bean sprouts", "cherry or plum tomatoes".
      const after = reason.startsWith("category:") ? [1] : [1, 2, 3, 4];
      return read(at - 1, through) && after.every((more) => read(at, through + more)) ? [{ at, through, reason }] : [];
    }));
    return named.filter((one) => !named.some((other) => other !== one && other.at >= one.at && other.through <= one.through))
      .map(({ at, through, reason }): [string, string] => [tokens.slice(at, through).join(" "), reason]);
  });
  return [...new Map(found)].map(([name, reason]) => ({ name, reason }));
}
