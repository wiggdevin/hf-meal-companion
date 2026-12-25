/** What a reply says about when they are busy or free. Only a look in their calendar at that day, or their own words, can tell that. */
import type { CalendarState } from "@/lib/coach/calendar";
import type { HistoryMessage } from "@/lib/coach/history";

export const LOOK_FIRST = "SYSTEM: You said when they are busy or free, or what their calendar shows, but they did not tell you, and you did not read that day in their calendar. Call get_busy_times for every day that you name, if you have that tool. If not, say that you cannot see their calendar, and give your advice without it.";
const NOT_SEEN: Record<CalendarState, string> = {
  off: "I cannot see your calendar", none: "I cannot see your calendar until you connect it in Settings", lost: "I cannot see your calendar until you connect it again in Settings",
  connected: "I could not see your calendar just now", unread: "I could not see your calendar just now",
};
/** `read`: the dates that get_busy_times gave in this turn. `before`: the chat until now. */
export type FreeTalk = { state: CalendarState; today: string; said: string; before: readonly HistoryMessage[]; read: readonly string[] };

const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const PART = "(?:mornings?|afternoons?|evenings?|nights?)", DAY = "(?:today|tonight|tomorrow|weekend|week|day|(?:sun|mon|tues|wednes|thurs|fri|satur)day)", CLOCK = "(?<!\\b(?:meals?|slot|set|step|level|option|part|week)\\s)\\b\\d{1,2}(?:[:.]\\d\\d)?(?:\\s?[ap]m)?";
const CALENDAR = "\\b(?:your|the|my|google)\\s(?:google\\s)?calendar\\b", MEETING = "(?:meetings?|appointments?|calls?)";
const TIME = `\\b(?:${DAY}|${PART}|noon|midday|midnight|hours?|then|until|till|before|after|from|between|at|by|all|\\d[\\d:.]*)\\b`;
/** "Gluten free" and "free of dairy" are about food, and "free to rest" is about nothing. */
const FREE = "(?<!\\b(?:gluten|dairy|lactose|milk|sugar|meat|nuts?|peanuts?|alcohol|caffeine|eggs?|soya?|wheat|grain|fat|salt|pain|symptoms?|fever|injury|smoke|stress|guilt|drug|allergens?)[\\s-])(?<!-)\\bfree(?!-|\\s(?:to|of|after\\sthat)\\b|\\sfrom\\s(?!\\d|noon|midday|now|then|\\w+day|tomorrow|breakfast|lunch|dinner))";
const OPEN = `(?:${FREE}|busy|clear|open|empty|full(?!\\sof\\b)|packed|booked|blocked|quiet)\\b`, BE = "(?:is|are|looks?|stays?|seems?|will\\sbe|shows?|says)", FEW = "(?:[\\w'’-]+\\s){0,2}?";
const CLAIMS = any(
  // "Your calendar is free", "Your schedule for Monday is clear until noon", "Your morning is open", "9 to 11 is free".
  `(?:${CALENDAR}|\\b(?:schedule|agenda|diary)|\\b${PART}|${CLOCK})(?:\\s(?:for|on|from|after|until|before|to|and|in)\\s[\\w\\s:]{1,20}?)?\\s${BE}\\s${FEW}${OPEN}`,
  // An empty or a full day can be one of the plan in this app.
  `\\b${DAY}\\s${BE}\\s${FEW}(?:${FREE}|busy|clear|packed|booked|(?:open|empty|full)\\s(?:until|till|before|after|from)\\b)`,
  `${CALENDAR}(?:\\s(?:for|on)\\s[\\w\\s]{1,20}?)?\\s(?:shows?|has|says|lists)\\s(?:that\\s)?(?:nothing\\s(?:until|till|before|after|from|on|at|in|${DAY})\\b|nothing\\W*$|no\\s(?:${MEETING}|events?|plans)|${FEW}(?:${MEETING}|events?|gaps?)\\b|you\\b|\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:[ap]m|to|until|-|–))`,
  `\\b(?:nothing|something|no\\s(?:events?|plans?)|an?\\s(?:\\w+\\s){0,2}(?:event|gap))\\b[^,;]*\\s(?:in|on)\\s${CALENDAR}(?!\\suntil\\syou)`,
  `\\b(?:according\\sto|based\\son|I(?:['’]ve|\\shave|\\sjust)*\\s(?:looked\\s(?:at|in|into|through)|checked|went\\sthrough|see\\s(?:in|on|from)))\\s${CALENDAR}`,
  `\\bno\\s(?:\\w+\\s)?${MEETING}\\b`, `\\byou(?:['’]ve|\\sonly\\shave|\\shave)(?:\\sgot)?\\s${FEW}(?:${MEETING}\\b|free\\s(?:hours?|slots?|time|windows?|${PART})|(?:gap|window|break)\\s(?:from|at|between|until|before|after)\\b)`,
  `\\b(?:there(?:['’]s|\\sis|\\sare)|I(?:\\scan)?\\s(?:see|saw|found))\\s(?:[\\w'’-]+\\s){0,3}?(?:(?:free|quiet)\\s(?:slots?|hours?|times?|windows?|gaps?|spots?|${PART})|(?:open|empty)\\s(?:hours?|windows?|${PART})|gap\\s(?:from|at|between)\\s(?:\\d|noon))`);
const YOU = `\\byou(?:['’]re|\\sare|['’]ll\\sbe|\\swill\\sbe|\\slook|\\sseem)\\s${FEW}(?:${FREE}|busy(?!\\s(?!morning|evening)\\w+ing\\b)|available|booked|tied\\sup|in\\s(?:an?\\s)?${MEETING})\\b`;
const YOU_THEN = any(`${YOU}[^,;]*${TIME}`), YOU_ARE = any(YOU), NOTHING_ON = any("\\byou(?:['’]ve|\\shave)(?:\\sgot)?\\snothing\\s(?:on\\b|until|till|before|after|in\\sthe|scheduled|booked)");
const FOOD = any("\\b(?:eat|ate|meals?|foods?|snacks?|fast(?:ing)?|log(?:ged)?|breakfast|lunch|dinner|protein|kcal|calories)\\b");
const ASKS = any("\\bcalendar\\b", "\\bam\\sI\\b[^.?!]*\\b(?:free|busy|available)\\b", "\\bdo\\sI\\shave\\s(?:anything|something|plans?|time|meetings?|appointments?)\\b(?!\\s(?:to\\seat|for\\s(?:breakfast|lunch|dinner)))");
/** "If you are free at 9", "I cannot see if your morning is free", "Look for a free hour in your calendar". */
const NOT_SAID = any("\\b(?:if|when|once|whether|unless|while|where|whenever|sure|cannot|can['’]?t|could\\snot|couldn['’]?t|unable|not\\sable|(?:do\\snot|don['’]?t)\\sknow|no\\sidea|put|add|write|look\\sfor|find|pick|choose|change)\\b", "\\buntil\\s(?:(?:your|the|this)\\s)?$");

const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);
/** "And" stays between two times: "free on Sunday and all Monday". */
const clauses = (said: string) => said.split(new RegExp(`(?<=[,;:–—])\\s+|\\s(?=(?:but|so|because)\\s)|\\s(?=and\\s(?!(?:on|the|this|next|\\w+\\s?day|${TIME})\\b))`, "i"));
/** The last part of a question says nothing. */
const told = (said: string) => { const parts = clauses(said); return said.endsWith("?") ? parts.slice(0, -1) : parts; };
const says = (part: string, form: RegExp) => { const found = form.exec(part); return found !== null && !NOT_SAID.test(part.slice(0, found.index)); };

/** The days of the week that the words name. */
function daysOf(text: string, today: string): Set<number> {
  const now = new Date(`${today}T12:00:00Z`).getUTCDay(), out = new Set<number>();
  for (const [name] of text.toLowerCase().matchAll(/\b(?:(?:sun|mon|tues|wednes|thurs|fri|satur)days?|today|tonight|tomorrow|this (?:morning|afternoon|evening)|weekend)\b/g)) {
    if (name === "weekend") { out.add(6); out.add(0); } else if (name === "tomorrow") out.add((now + 1) % 7);
    else { const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(name.slice(0, 3)); out.add(day < 0 ? now : day); }
  }
  return out;
}

const AT = `(?:\\b(?:${DAY}|${PART}|(?:at|by|around|from|after|before|until|till)\\s(?:about\\s)?(?:\\d|noon|midday|breakfast|lunch|dinner|work|school)|\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:[ap]m|to|till|until|-|–))(?!\\w*-)|\\d\\s?[-–]\\s?\\d)`;
const OFF = "off(?=\\W*$|\\s(?:on|at|from|after|until|work|school|today|tonight|tomorrow|all|this|next|the\\s(?:day|whole|rest)|\\w+day)\\b)", AWAY = `(?:${FREE}|busy|available|${OFF}|booked|working|away|travell?ing|at\\s(?:work|school|the\\soffice)|in\\s(?:class|(?:an?\\s)?${MEETING}))\\b`;
/** "I'm free after 6", "my morning is packed", "work is 9 to 5", "I finish at 5", "after 5 is best". */
const TELLS = any(`\\bI(?:['’]?m|\\sam|['’]ll\\sbe|\\swill\\sbe)\\b(?=[^,;]*${AT})[^,;]*\\b${AWAY}`, `\\bmy\\s(?:google\\s)?(?:calendar|schedule|agenda|${PART}|${DAY})(?:\\s\\w+)?\\s(?:is|are|looks?|has|will\\sbe)\\b[^,;]*\\b(?:${OPEN}|nothing|${OFF}|${MEETING}|work|class)`,
  `\\b(?:${MEETING}|work(?!\\s?outs?\\b|ing\\sout\\b)|class(?:es)?|school|shifts?|kids|flight|office)\\b[^,;]*${AT}`, `\\bI\\s(?:\\w+\\s)?(?:finish|start|leave|wake\\sup|get\\s(?:off|up|home|back)|come\\shome|can|have\\s(?:time|an?\\s(?:free\\s)?hour|\\w+\\shours?))\\b[^,;]*${AT}`,
  "^\\W*(?:after|before|from|between|until|around)\\s\\d[^,;]*\\b(?:is|works?|suits?|best|fine|good)\\b");
const ASKED = /^\W*(?:and\s|but\s|so\s)?(?:do|does|did|is|are|am|was|can|could|should|will|when|if|what|how|would)\b/i;
const tells = (text: string) => sentences(text).flatMap(told).filter((part) => !ASKED.test(part) && says(part, TELLS));

/** The parts of a sentence that say when they are busy or free, and that nobody can know. */
function madeUp(sentence: string, talk: FreeTalk): string[] {
  const asked = ASKS.test(talk.said), food = FOOD.test(sentence) || FOOD.test(talk.said);
  return told(sentence).filter((part) => {
    if (talk.state === "off" && !asked && !/\bcalendar\b/i.test(part)) return false;
    return (says(part, CLAIMS) || says(part, asked ? YOU_ARE : YOU_THEN) || (!food && says(part, NOTHING_ON))) && !known(part, talk);
  });
}
/** It was read, they said it themselves, or a reply that passed this check said it. */
function known(part: string, { read, today, said, before }: FreeTalk): boolean {
  const named = daysOf(part, today), seen = read.map((date) => new Date(`${date}T12:00:00Z`).getUTCDay());
  if (read.length && [...named].every((day) => seen.includes(day))) return true;
  const own = tells(said), asked = daysOf(own.reduce((text, mine) => text.replace(mine, " "), said), today), days = named.size ? named : asked;
  const same = (from: Set<number>) => !days.size || [...from].some((day) => days.has(day));
  const ofPerson = (mine: string) => { const from = daysOf(mine, today); return !from.size || same(from); };
  return own.some(ofPerson) || before.some((m) => m.role === "user" ? tells(m.content).some(ofPerson)
    : sentences(m.content).flatMap(told).some((theirs) => { const from = daysOf(theirs, today); return (says(theirs, CLAIMS) || says(theirs, YOU_THEN)) && same(from.size ? from : daysOf("today", today)); }));
}

export const claimsFree = (text: string, talk: FreeTalk) => sentences(text).some((said) => madeUp(said, talk).length > 0);
const NOT_THERE = "\\b(?:cannot|can['’]?t|could\\snot|couldn['’]?t|did\\snot|didn['’]?t|unable|not|no|unavailable|unreadable|down)\\b";
const SAYS_SO = any(`${NOT_THERE}[^.?!]*\\bcalendar\\b`, `\\bcalendar\\b[^.?!]*${NOT_THERE}`), LOOKED = /^\W*(?:and\s|so\s)?I(?:['’]ve|\shave|\sjust)*\s(?:looked|checked)\W*$/i;
/** The advice stays, and the first thing that nobody knows becomes what is true. When nothing is wrong (a look that failed), what is true comes first. */
export function withoutFree(text: string, talk: FreeTalk): string {
  const line = talk.read.length ? "I did not see that day in your calendar" : NOT_SEEN[talk.state]; let done = false;
  const kept = sentences(text).flatMap((part) => {
    const wrong = madeUp(part, talk); if (!wrong.length) return [part];
    const rest = clauses(part).filter((bit) => !wrong.includes(bit) && !LOOKED.test(bit)).join(" ").replace(/^(?:(?:and|but|so|then|which means|that means)\s)+/i, "");
    const left = /\w\s+\w/.test(rest) ? rest.replace(/[\s,;:–—]+$/, "") : "", first = !done; done = true;
    if (!first) return left ? [`${left.charAt(0).toUpperCase()}${left.slice(1)}`] : [];
    return [`${line}${left ? `, so check it first: ${left.charAt(0).toLowerCase()}${left.slice(1)}` : "."}`];
  }).join(" ");
  return SAYS_SO.test(kept) ? kept : `${line}. ${kept}`;
}
