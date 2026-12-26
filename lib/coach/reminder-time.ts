/** How a person says when a reminder has to come: a moment, a part of the day, and again and again (docs/specs/reminders.md). */
export const anyOf = (...parts: string[]) => new RegExp(parts.join("|"), "i");
/** One kind of quote, "8 p.m." as "8 pm", and no odd spaces. */
export const tidy = (text: string): string => text.normalize("NFKC").replace(/[’‘´`]/g, "'").replace(/\b([ap])\.\s?m\b\.?/gi, "$1m").replace(/[^\S\n]+/g, " ").trim();

const UNIT = "(?:min(?:ute)?s?|h(?:ou)?rs?|days?|weeks?)", 
  MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
export const CLOCK_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
export const DAY = "(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?)";
/** "In 20 minutes". */
export const IN_A_WHILE = `in (?:about )?(?:\\d+|an?|half an?|a (?:couple of|few)|${CLOCK_WORD}|fifteen|twenty|thirty|forty-?five)[ -]?${UNIT}`;
const HOUR = `(?:(?:half past|quarter (?:past|to)|\\d{1,2} (?:past|to)) )?(?:(?:[01]?\\d|2[0-4])(?:[:.]\\d{2})?|${CLOCK_WORD}(?: (?:fifteen|thirty|forty-?five))?)`;
const COUNTED = "(?:mg|mcg|ml|iu|g|kg|units?|grams?|pills?|tablets?|capsules?|doses?|times|reps|sets)";
const MOMENT = [
  `\\b${HOUR} ?(?:[ap]m\\b|o'?clock\\b)`, `(?:\\b(?:at|by|around|about|until|till|before|after|from|it's)|@) ?${HOUR}(?: ?[ap]m)?\\b(?! ?${COUNTED}\\b)`, "\\b\\d{1,2}:\\d{2}\\b",
  `\\b(?:half past|quarter (?:past|to)) (?:\\d{1,2}|${CLOCK_WORD})\\b`, `\\b${IN_A_WHILE}\\b`,
  `\\b(?:on )?(?:the )?\\d{1,2}(?:st|nd|rd|th)\\b(?: (?:of )?${MONTH}\\b)?`, `\\b${MONTH} \\d{1,2}\\b`, `\\b\\d{1,2} ${MONTH}\\b`, "\\b\\d{4}-\\d{2}-\\d{2}\\b", "\\bon \\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b",
];
const MOMENTS = new RegExp(MOMENT.join("|"), "gi"), CLOCKS = new RegExp(MOMENT.slice(0, 4).join("|"), "gi"), DATES = new RegExp(MOMENT.slice(5).join("|"), "gi");
const TIMES = new RegExp([...MOMENT, `\\b(?:(?:every|each|on|next|this|in the|the) )?(?:${DAY}|days?|(?:week)?(?:morning|afternoon|evening|night)s?|weekdays?|weekends?|week)\\b`,
  "\\b(?:today|tonight|tomorrow|daily|nightly|weekly|noon|midday|midnight|now|later)\\b"].join("|"), "gi");
/** "At 8", "in 20 minutes" and "on the 3rd" go. The numbers that stay count something. */
export const withoutMoments = (text: string): string => tidy(text).replace(MOMENTS, " ");
export const withoutTimes = (text: string): string => tidy(text).replace(TIMES, " ");

/** "On the 31st", "Dec 5". "The 2nd" can be the second one of a list. */
export const saysDate = (text: string): boolean => A_DATE.test(tidy(text));
const A_DATE = anyOf("\\bon (?:the )?\\d{1,2}(?:st|nd|rd|th)\\b", ...MOMENT.slice(6));

/** Beside such words the clock is not when it has to come: "at noon to cancel my 5 pm appointment", "8 am is too early, make it 9". */
const ELSEWHERE = /\b(?:noon|midday|midnight|instead of|[ap]m (?:is|was|seems|feels)(?: \w+){0,2} too|(?:it|that) \d{1,2}(?!\d|(?:[:.]\d{2})? ?[ap]m)|(?:my|our|their|the|this|that) \d{1,2}(?:[:.]\d{2})? ?[ap]m [a-z]+)\b/i;
/** The one time that they named, as "17:00". Null when there is more than one, when it has no am or pm, or when it is counted from ("before 5 pm", "5 pm Berlin time"). */
export function onlyTime(text: string): string | null {
  const said = tidy(text), clocks = [...said.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))? ?([ap])m\b/gi)], hours = said.replace(DATES, " ").match(CLOCKS) ?? [];
  if (clocks.length !== 1 || hours.length !== 1 || ELSEWHERE.test(said) || /\b(?:before|after|until|till|past|to \d|from|in \d+|time|[ecmp][sd]?t|utc|gmt|earlier|(?:minutes?|mins?|hours?|hrs?))\b/i.test(said)) return null;
  const [, hour, minute = "00", half] = clocks[0];
  return `${String((Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${minute}`;
}

/** Anything that says when: "at 5", "tomorrow morning", "in an hour", "after lunch". */
const WHEN = anyOf("\\d", `\\b(?:${CLOCK_WORD}|fifteen|twenty|thirty|forty|fifty|half|quarter|noon|midday|midnight|(?:to|week)?nights?|mornings?|afternoons?|evenings?|hours?|hourly|hrs?|minutes?|mins?`
  + "|breakfast|lunch|dinner|supper|bed(?:time)?|wake|later|soon|before|after|same time)\\b");
export const saysWhen = (text: string): boolean => WHEN.test(text);
const AGAIN = anyOf("\\b(?:every|each|daily|nightly|weekly|week(?:day|end|night)s?|(?:mon|tues|wednes|thurs|fri|satur|sun|to)?days|mornings|afternoons|evenings|nights|always|regular(?:ly)?|repeat\\w*|recurring"
  + "|(?:a|per|all) (?:day|week)|habit|from now on|m ?w ?f)\\b");
const DAY_NAMES = new RegExp(`\\b${DAY}\\b`, "gi");
/** "Every day", "on Mondays", "Mon/Wed/Fri", "Monday to Friday". Without such words a reminder comes once. */
export const saysAgain = (text: string): boolean => AGAIN.test(text) || new Set(text.match(DAY_NAMES)?.map((day) => day.slice(0, 3).toLowerCase())).size > 1;
