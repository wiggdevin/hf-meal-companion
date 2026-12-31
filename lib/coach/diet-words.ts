/**
 * Low FODMAP, read from the words of an answer. A lookup judges one phrase at a time, six at most: it takes the "apple" of an "Apple Watch" for the fruit
 * and never reaches the shallots at the end. The other choices have a rule on the account, which the lookups of the answer check.
 */
import { readText } from "@/lib/coach/card-words";
import { dietChoiceFinding } from "@/lib/policy/diet-choices";

export type OffDiet = { name: string; reason: string };

/** Why low FODMAP leaves a name out, or `null`. The name is read as a list too: "coffee with black beans" is not only the coffee. */
export function highFodmapName(name: string): string | null {
  const reason = dietChoiceFinding(["low_fodmap"], { foodName: name })?.reason;
  const listed = reason ? null : dietChoiceFinding(["low_fodmap"], { foodName: null, ingredientsText: name })?.reason;
  // The fruits are complete by the name, and only there "tomatoes, cherry" is one food.
  return reason ?? (listed?.startsWith("category:") ? listed : null);
}

const EATEN = "(?:eat|eating|have|having|had|add|adding|chop|chopped|pitted|stuffed|dried|fresh|medjool)";
/** Said about a phone, a day or a training, and not a food. */
const NOT_A_FOOD: readonly RegExp[] = [
  /\bapple (?:app|calendar|fitness|health|maps|music|pay|podcasts|store|tv|wallet|watch(?:es)?)\b/g,
  new RegExp(`(?<!\\b${EATEN} (?:(?:a|an|another|one|the|pitted|fresh) )*)\\bdate\\b(?! (?:balls?|bars?|bites?|cake|energy|loaf|paste|pudding|squares?|sugar|syrup)\\b)`, "g"),
  /\b(?:both|calendar|due|end|exact|new|other|race|session|start|training|travel|trip|what|which) dates\b|\bdates (?=(?:are you|did you|do you|for (?:the|your) (?:plan|race|trip)|on (?:the|your) calendar|work)\b)/g,
  // A ramp and a pulse are plants on a list, and a pace and a heartbeat in a sentence.
  /(?<!\b(?:chopped|fresh|grilled|pickled|sauteed|wild) )\bramps?\b/g,
  /\bpulse\b|\b(?:glute|lunge|mini|plank|quick|short|slow|small|squat) pulses\b|\bpulses (?=(?:at|for)\b)/g,
  /\bthe cherry on (?:the cake|top)\b|\bspill(?:ed|ing)? the beans\b/g,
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
