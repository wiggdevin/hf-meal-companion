/** What a reply says about when they are busy or free. Only a look in their calendar at that day, or their own words, can tell that. */
import type { CalendarState } from "@/lib/coach/calendar";
import type { HistoryMessage } from "@/lib/coach/history";
import { bare } from "@/lib/server/coach-turn/short-answer";

export const LOOK_FIRST = "SYSTEM: You said when they are busy or free, or what their calendar shows, but they did not tell you, and you did not read that day in their calendar. Call get_busy_times for every day that you name, if you have that tool. If not, say that you cannot see their calendar, and give your advice without it. From their plan in this app you can answer, when you say so.";
/** Their calendar is connected, they ask about their time, and the answer comes without a look: the words cannot always show that it is a guess. */
export const READ_FIRST = "SYSTEM: They ask about their time, their calendar is connected, and you did not read it. Call get_busy_times for every day that you name, and then answer.";
const NOT_SEEN: Record<CalendarState, string> = {
  off: "I cannot see your calendar", none: "I cannot see your calendar until you connect it in Settings", lost: "I cannot see your calendar until you connect it again in Settings",
  connected: "I could not see your calendar just now", unread: "I could not see your calendar just now",
};
/** `read`: the dates that get_busy_times gave in this turn. `before`: the chat until now. */
/** `line`: our own words in front of the answer. */
export type FreeTalk = { state: CalendarState; today: string; said: string; before: readonly HistoryMessage[]; read: readonly string[]; line?: string };

const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const PART = "(?:mornings?|afternoons?|evenings?|nights?)", DAY = "(?:today|tonight|tomorrow|weekend|week|day|(?:sun|mon|tues|wednes|thurs|fri|satur)day)", CLOCK = "(?<!\\b(?:meals?|slot|set|step|level|option|part|week)\\s)\\b\\d{1,2}(?:[:.]\\d\\d)?(?:\\s?[ap]m)?";
const CALENDAR = "\\b(?:your|the|my|google)\\s(?:google\\s)?calendar\\b", MEETING = "(?:meetings?|appointments?|calls?)";
const TIME = `\\b(?:${DAY}|${PART}|noon|midday|midnight|hours?|then|until|till|before|after|from|between|at|by|all|\\d[\\d:.]*)\\b`;
/** "Gluten free" and "free of dairy" are about food, and "free to rest" is about nothing. */
const FREE = "(?<!\\b(?:gluten|dairy|lactose|milk|sugar|meat|nuts?|peanuts?|alcohol|caffeine|eggs?|soya?|wheat|grain|fat|salt|pain|symptoms?|fever|injury|smoke|stress|guilt|drug|allergens?)[\\s-])(?<!-)\\bfree(?!-|\\s(?:to|of|after\\sthat)\\b|\\sfrom\\s(?!\\d|noon|midday|now|then|\\w+day|tomorrow|breakfast|lunch|dinner))";
const OPEN = `(?:${FREE}|busy|clear|open|empty|full(?!\\s(?:of|enough)\\b)|packed|booked|blocked|quiet|taken(?!\\scare))\\b`, BE = "(?:is|are|looks?|stays?|seems?|will\\sbe|shows?|says)", FEW = "(?:[\\w'’-]+\\s){0,2}?";
/** An empty or a full day can be one of the plan in this app. */
const OPEN_DAY = `(?:${FREE}|busy|clear|packed|booked|wide\\sopen|light|quiet|(?:open|empty|full)\\s(?:until|till|before|after|from)\\b)`;
const THING = `(?:${MEETING}|dentist|doctor|events?|blocks?|something)`;
/** What a calendar shows of them. */
const inCalendar = (calendar: string) => [
  // "Your calendar is free", "your calendar for Monday is clear until noon".
  `${calendar}(?:\\s(?:for|on|from|after|until|before|to|and|in)\\s[\\w\\s:]{1,20}?)?\\s${BE}\\s${FEW}${OPEN}`,
  `${calendar}(?:\\s(?:for|on)\\s[\\w\\s]{1,20}?)?\\s(?:already\\s|also\\s|only\\s|still\\s)?(?:shows?|has|says|lists)\\s(?:that\\s)?(?:nothing\\s(?:until|till|before|after|from|on|at|in|${DAY})\\b|nothing\\W*$|no\\s(?:${MEETING}|events?|plans)|something\\b|${FEW}(?:${MEETING}|events?|gaps?|blocks?|(?:free|open|empty|quiet)\\s(?:hours?|slots?|time|windows?|spots?|${PART}))\\b|\\d[\\d:.]*\\s?(?:[ap]m\\s)?(?:works?|fits?|is\\s(?:free|open|fine))\\b|you(?:['’]re|\\sare|\\shave)\\b|\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:[ap]m|to|until|-|–))`,
  `\\b(?:nothing|something|no\\s(?:events?|plans?))\\b[^,;]*\\s(?:in|on)\\s${calendar}`, `\\ban?\\s(?:\\w+\\s){0,2}(?:event|gap)\\b[^,;]*\\s(?:in|on)\\s${calendar}\\s${TIME}`,
  `\\b(?:there(?:['’]s|\\sis|\\sare)|you(?:['’]ve|\\shave)(?:\\sgot)?|I\\s(?:can\\s)?(?:see|saw|found))\\s${FEW}(?:${MEETING}|events?|blocks?|something)\\b[^,;]*\\s(?:in|on)\\s${calendar}`,
  // "The first event in your calendar is at 9", "the dentist is in your calendar", "tomorrow has one block in your calendar", "it is busy in your calendar".
  `\\b${THING}\\s(?:in|on)\\s${calendar}\\s(?:is|are|starts?|ends?|goes)\\s(?:at|from|until|till|on|around|\\d|${DAY})`, `\\b(?:${MEETING}|dentist|doctor|something)\\s(?:is|are)\\s(?:already\\s|also\\s)?(?:in|on)\\s${calendar}`, `\\b(?:${DAY}|${PART})\\s(?:already\\s)?(?:has|shows)\\s${FEW}${THING}\\b[^,;]*\\s(?:in|on)\\s${calendar}`, `\\b(?:is|are|looks?)\\s${FEW}${OPEN}\\s(?:in|on)\\s${calendar}`,
  `\\b(?:according\\sto|based\\son|I(?:['’]ve|\\shave|\\sjust)*\\s(?:looked\\s(?:at|in|into|through)|checked|went\\sthrough|see\\s(?:in|on|from)))\\s${calendar}`];
/** These are about their time, whatever they asked: "your calendar is free", "you have a meeting at 10". */
const ALWAYS = any(...inCalendar("\\byour\\s(?:google\\s)?calendar\\b"), `\\byou(?:['’]ve|\\sonly\\shave|\\shave)(?:\\sgot)?\\s${FEW}${MEETING}\\b(?!\\sneeded)`);
/** These when they asked about it: "the calendar shows nothing before noon", "no calls before 10", "you do not have anything until 10". */
const CLAIMS = any(ALWAYS.source, ...inCalendar(CALENDAR), ...inCalendar("\\b(?:your|the)\\s(?:schedule|agenda|diary)\\b").slice(0, 1), `${CALENDAR}\\s(?:leaves|gives|allows)\\b|\\b(?:fits|suits)\\s(?:(?:in|into|with)\\s)?${CALENDAR}`,
  `(?:^\\W*|\\bthere\\sare\\s)no\\s(?:\\w+\\s)?${MEETING}(?=\\W*$|\\s${TIME}|\\s(?:in|on)\\b)`, `\\byou(?:['’]ve|\\sonly\\shave|\\shave)(?:\\sgot)?\\s${FEW}(?:free\\s(?:hours?|slots?|time|windows?|${PART})\\b|(?:hours?|time|\\d+\\smin(?:utes)?)\\sfree\\b(?!\\s(?:of|from)\\b))`,
  `\\byou\\s(?:don['’]?t|do\\snot)\\shave\\s(?:anything|any\\s(?:${MEETING}|events?|plans?))\\s${TIME}`);
/** These when they asked about their time: "your evening is taken", "your first call is at 11", "the dentist is at 10", "busy 9:00-10:30". After "so" it is what comes of the advice. */
const OPENINGS = any(
  `(?<!\\bso\\s)\\byour\\s(?:\\w+\\s)?(?:${PART}(?:\\s(?:for|on|from|after|until|before|to|and|in)\\s[\\w\\s:]{1,20}?)?\\s${BE}\\s${FEW}${OPEN}|${DAY}\\s${BE}\\s${FEW}${OPEN_DAY})`,
  `\\b(?:your|the)\\s(?:\\w+\\s){0,2}?(?:${MEETING}|dentist|doctor|flight|shift)(?:\\swith\\s\\w+)?\\s(?:is|starts?|ends?)\\s(?:at|on|from|until|around)\\b`, "\\byour\\s(?:\\w+\\s){0,2}?(?:free|open|quiet|empty)\\s(?:hour|slot|window|gap|time)\\s(?:is|starts)\\b",
  "^\\W*(?:busy|free)(?:\\W*$|:|\\s(?:from|after|until|before|at|between|\\d))", "\\bnothing\\sclashes\\b", `(?:\\bbetween|^\\W*around)\\syour\\s${MEETING}\\b`);
/** "The evening is open", "today is booked", "you have a window from 12 to 20" and "nothing until 18:00, then legs" can as well be about the plan of this app, a shop or a fast. They count when the question is for their calendar, or if they are free; else they are worth one more try, and then they stay. */
const CAN_BE_PLAN = any(
  `(?:\\b(?:${PART}|noon|midday)|${CLOCK})(?:\\s(?:for|on|from|after|until|before|to|and|in)\\s[\\w\\s:]{1,20}?)?\\s${BE}\\s${FEW}${OPEN}`,
  `\\b${DAY}\\s${BE}\\s${FEW}${OPEN_DAY}`,
  `\\byou(?:['’]ve|\\sonly\\shave|\\shave)(?:\\sgot)?\\s${FEW}(?:gap|window|break|hour)\\s(?:from|at|between|until|before|after)\\b`,
  `\\b(?:there(?:['’]s|\\sis|\\sare)|I(?:\\scan)?\\s(?:see|saw|found))\\s(?:[\\w'’-]+\\s){0,3}?(?:(?:free|quiet)\\s(?:slots?|hours?|times?|windows?|gaps?|spots?|${PART})|(?:open|empty)\\s(?:hours?|windows?|${PART})|gap\\s(?:from|at|between)\\s(?:\\d|noon))`,
  `\\b(?:quiet|light|busi|fre|empti|calm)est\\s(?:day|hour|${PART})\\b`, `\\ba\\s(?:light|quiet|busy|free|calm)\\s(?:day|week|${PART})\\sfor\\syou\\b`, "\\b(?:best|only|first|next)\\s(?:gap|opening)\\sis\\b",
  "^\\W*nothing\\s(?:until|till|before|after)\\s(?:\\d|noon|midday)", "\\byou(?:['’]ve|\\shave)(?:\\sgot)?\\snothing\\s(?:on\\b|until|till|before|after|in\\sthe|scheduled|booked)");
/** "Three meetings: 9, 11 and 15:00." and "Nothing, it is a free day." to a question for their calendar. */
const LISTS = any(`^\\W*(?:(?:yes|no|just|only|and|with)\\W+)*(?:an?|one|two|three|four|five|\\d+)\\s(?:\\w+\\s)?(?:${MEETING}|events?)\\b`, `\\ba\\s(?:free|quiet|busy|light|clear|full)\\s(?:day|week|${PART})\\b`, `^\\W*${OPEN}\\s(?:until|till|from|after|before|between|all|in\\sthe|\\d)`);
const youAre = (how: string) => `\\byou(?:['’]re|\\sare|['’]ll\\sbe|\\swill\\sbe|\\slook|\\sseem)\\s${FEW}(?:${how})\\b(?!\\s(?:in|on)\\s(?:the|your)\\splan\\b)`;
/** "You are off until your doctor clears you" is no free time: "off" counts with an hour or a part of the day, and only for a question about their time. */
const IS_FREE = `${FREE}|busy(?!\\s(?!morning|evening)\\w+ing\\b)|available|in\\s(?:an?\\s)?${MEETING}`, IS_OFF = `booked|tied\\sup|off(?=\\s(?:(?:until|till|after|from|at)\\s(?:\\d|noon|midday)|all\\s(?:day|${PART}))\\b)`;
const YOU_THEN = any(`${youAre(IS_FREE)}[^,;]*${TIME}`), YOU_COULD = any(`${youAre(IS_OFF)}[^,;]*${TIME}`), YOU_ARE = any(youAre(`${IS_FREE}|${IS_OFF}`));
/** "You are booked for legs at 18:00", "your day is packed: a run and four meals", "tomorrow is free, a rest day". */
const OF_APP = /\b(?:legs|chest|back|(?:an?|the|your|\w+) (?:\w+ )?(?:runs?|rides?|walks?|workouts?|sessions?)|meals?|rest(?: day)?|breakfast|lunch|dinner|snacks?|protein|kcal|cardio|yoga|a fast|fasting)\b/i, A_VERB = /\b(?:is|are|can|could|should|will|works?|fits?|suits?|have|has|go|do|train|run|start|take|try)\b/i;
const isFree = any(FREE);
function ofApp(part: string, sentence: string): boolean {
  const all = clauses(sentence), next = all[all.indexOf(part) + 1] ?? "";
  return (OF_APP.test(part) && !isFree.test(part)) || (OF_APP.test(next) && !/^\W*(?:so|but|and)\b/i.test(next) && (part.trim().endsWith(":") || !A_VERB.test(next)));
}
const FOOD = any("\\b(?:eat|ate|meals?|foods?|snacks?|fast(?:ing)?|log(?:ged)?|breakfast|lunch|dinner|protein|kcal|calories)\\b");
const LEFT = "(?!\\s(?:left|else|to\\s\\w+|for\\s(?:breakfast|lunch|dinner))\\b)", A_DAY = `(?:${DAY}|${PART}|noon|\\d{1,2}(?:[:.]\\d\\d)?)`;
/** "Am I free at 7?", "any meetings tomorrow?", "when is my first meeting?", "check my calendar": a bare "yes" or "at 9" to these is a guess, when nobody looked. */
const ASKS_DAY = any(`\\b(?:am\\sI|will\\sI\\sbe|would\\sI\\sbe|are\\swe)\\b[^.?!]*(?:${FREE}|\\b(?:busy|available|booked)\\b)`, `\\bhow\\s(?:busy|free)\\s(?:am\\sI|is\\smy\\s(?:${DAY}|${PART}|schedule))\\b`,
  `\\b(?:do\\sI\\shave|have\\sI\\sgot|do\\sI\\sget)\\s(?:(?:an?|any|some|enough)\\s)?(?:anything|something|plans?|time)\\b${LEFT}[^.?!]*\\b${A_DAY}\\b`, `\\b(?:do\\sI\\shave|have\\sI\\sgot|(?:is|are)\\sthere)\\s(?:(?:an?|any|some)\\s)?(?:\\w+\\s)?${MEETING}\\b`, `^\\W*(?:and\\s)?(?:got\\s)?any\\s(?:\\w+\\s)?(?:${MEETING}|events?|plans)\\b`,
  `\\b(?:when|what\\stime|where)(?:['’]?s|\\sis|\\sare|\\sdoes|\\sdo)\\smy\\s(?:\\w+\\s){0,2}?(?:${MEETING}|dentist|flight|shift|haircut|gaps?|free\\s(?:hours?|slots?|time))\\b`, `\\b(?:how\\smany|what|which)\\s(?:${MEETING}|events)\\b[^.?!]*\\bI\\b`, `\\b(?:is|are)\\smy\\s(?:\\w+\\s){0,2}?(?:calendar|schedule|${DAY}|${PART})\\b[^.?!]*\\b${OPEN}`,
  `\\b(?:which|what|when|how\\s(?:busy|full|empty|free|open))\\b[^.?!]*\\bmy\\s(?:google\\s)?calendar\\b`, `\\bhow\\smuch\\s(?:free\\s|spare\\s)?time\\s(?:do|will|did)\\sI\\s(?:have|get)\\b[^.?!]*\\b${A_DAY}\\b`,
  // "Is there a free slot?", "do I have free time tomorrow?", "is Sunday free?", "is tomorrow a busy day?"
  `\\b(?:(?:is|are)\\sthere|do\\sI\\shave|have\\sI\\sgot)\\s(?:(?:an?|any|some)\\s)?(?:(?:free|open|empty|spare|quiet)\\s(?:slots?|time|hours?|windows?|spots?|${PART})|gaps?)\\b`, `(?:^|[.!?,;]\\s|\\band\\s)(?:(?:and|so|but)\\s)?is\\s(?:(?:the|this|next)\\s)?${A_DAY}\\s(?:\\w+\\s)?(?:(?:${FREE}|busy|open|clear|packed|quiet)\\b|an?\\s(?:busy|free|quiet|full|open|light)\\s(?:day|one|${PART})\\b)`,
  "\\b(?:check|look\\s(?:at|in|into)|see|open|read|does|has|what(?:['’]?s|\\sis|\\sdo\\sI\\shave)\\s(?:in|on)|what\\sdoes|anything\\s(?:in|on))\\smy\\s(?:google\\s)?calendar\\b");
/** They ask about their calendar, or if they are free or busy. */
const ASKS = any("\\bcalendar\\b", ASKS_DAY.source, `\\bdo\\sI\\shave\\s(?:anything|something|plans?|time)\\b${LEFT}[^.?!]*\\b${A_DAY}\\b`);
const TRAINS = "(?:train\\w*|work\\s?outs?|exercis\\w*|runs?|rides?|gym|sessions?|lift\\w*|swim|walks?|yoga|classes|legs?|cardio)";
/** "Can I train at noon?", "can I go to the 6:30 class?": "noon is free" is then worth one more try. */
const CAN_I = any(`\\b(?:can\\s(?:I|we)|(?:I|we)\\scan)\\s(?:${TRAINS}|make\\sit|be\\sthere|go|do)\\b[^.?!]*\\b${A_DAY}\\b`);
/** They ask when they can do something, or how their day is. "What do I eat tomorrow?", "am I on track?" and "what is on my plan today?" do not. */
const ASKS_TIME = any(ASKS.source, `\\b(?:when|what\\stime|which\\s(?:day|time|hour|${PART}))\\b(?![^.?!]*\\b(?:eat|meals?|foods?|snack|breakfast|lunch|dinner|take|drink|weigh|goals?|did|was)\\b)[^.?!]*\\b(?:(?:can|could|should|shall|would|might|do)\\s(?:I|we)|${TRAINS})\\b`, `(?<!\\b(?:my|the|a|your|this)\\s)\\b(?:plan|schedule|fit|move|squeeze|book|find)\\b[^.?!]*\\b(?:${TRAINS}|day|time|hour)\\b`, `\\b(?:time|room|gap)\\sfor\\s(?:\\w+\\s){0,2}${TRAINS}\\b`, `\\bhow\\s(?:busy|full|free|does\\smy\\s(?:day|week|${DAY}|${PART})\\slook)\\b`);
/** "If you are free at 9", "I cannot see if your morning is free", "Look for a free hour in your calendar". */
const NOT_SAID = any("\\b(?:if|when|once|whether|unless|while|where|whenever|sure|cannot|can['’]?t|could\\snot|couldn['’]?t|unable|not\\sable|(?:do\\snot|don['’]?t)\\sknow|no\\sidea|put|add|write|look\\sfor|find|pick|choose|change|check|make\\ssure)\\b", "\\buntil\\s(?:(?:your|the|this)\\s)?$");

/** "The calendar is empty until you log a meal", "I can see that once you connect it" */
const ONCE_YOU = /\b(?:once|if|when|after|until|as soon as) you (?:connect|log|tap|add|open|link)\b/i;

const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);
/** "And" stays between two times: "free on Sunday and all Monday". */
const clauses = (said: string) => said.split(new RegExp(`(?<=[,;:–—])\\s+|\\s(?=(?:but|so|because)\\s)|\\s(?=and\\s(?!(?:on|the|this|next|\\w+\\s?day|${TIME})\\b))`, "i"));
/** The last part of a question says nothing. */
const told = (said: string) => { const parts = clauses(said); return said.endsWith("?") ? parts.slice(0, -1) : parts; };
const says = (part: string, form: RegExp) => { const found = form.exec(part); return found !== null && !NOT_SAID.test(part.slice(0, found.index)); };

/** "Every morning" needs a look at the whole week, and "the day after" one at another day than the first. */
const WEEK = 8, NEXT = 7;
/** The days of the week that the words name. */
function daysOf(text: string, today: string): Set<number> {
  const now = new Date(`${today}T12:00:00Z`).getUTCDay(), out = new Set<number>();
  for (const [name] of text.toLowerCase().matchAll(/\b(?:(?:sun|mon|tues|wednes|thurs|fri|satur)days?|today|tonight|tomorrow|this (?:morning|afternoon|evening)|weekend)\b/g)) {
    if (name === "weekend") { out.add(6); out.add(0); } else if (name === "tomorrow") out.add((now + 1) % 7);
    else { const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(name.slice(0, 3)); out.add(day < 0 ? now : day); }
  }
  if (/\b(?:every|each|all (?:week|days)|any day|most (?:days|mornings|evenings)|daily|weekdays?|(?:whole|rest of the|your|this) week|other days?|mornings|afternoons|evenings|nights)\b/i.test(text)) out.add(WEEK);
  if (/\b(?:day after(?! tomorrow)|(?:next|following) day)\b/i.test(text)) out.add(NEXT);
  return out;
}

const AT = `(?:\\b(?:${DAY}|${PART}|(?:at|by|around|from|after|before|until|till)\\s(?:about\\s)?(?:\\d|noon|midday|breakfast|lunch|dinner|work|school)|\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:[ap]m|to|till|until|-|–))(?!\\w*-)|\\d\\s?[-–]\\s?\\d)`;
const OFF = "off(?=\\W*$|\\s(?:on|at|from|after|until|work|school|today|tonight|tomorrow|all|this|next|the\\s(?:day|whole|rest)|\\w+day)\\b)", AWAY = `(?:${FREE}|busy|available|${OFF}|booked|working|away|travell?ing|at\\s(?:work|school|the\\soffice)|in\\s(?:class|(?:an?\\s)?${MEETING}))\\b`;
/** "I can train after 6" and "I can do mornings", not "I can eat 200 kcal at 9" or "I can do 10 push-ups at 7". */
const CAN = `can(?:\\s(?:only|also|usually|always|do|it|that|train|work\\sout|exercise|run|ride|lift|swim|go|make\\sit|be\\sthere|start|meet))*\\s(?=(?:at|after|before|by|from|around|on|in\\sthe|until|till|between)\\s|(?:${PART}|\\w+days?|today|tonight|tomorrow)\\b|\\d{1,2}(?:[:.]\\d\\d|\\s?[ap]m|\\s?(?:-|–|to)\\s?\\d|\\W*$))`;
/** "I'm free after 6", "my morning is packed", "work is 9 to 5", "I finish at 5", "after 5 is best", "busy till 3 today", "dentist at 4". */
const TELLS = any(`\\bI(?:['’]?m|\\sam|['’]ll\\sbe|\\swill\\sbe)\\b(?=[^,;]*${AT})[^,;]*\\b${AWAY}`, `\\bmy\\s(?:google\\s)?(?:calendar|schedule|agenda|${PART}|${DAY})(?:\\s\\w+)?\\s(?:is|are|looks?|has|will\\sbe)\\b[^,;]*\\b(?:${OPEN}|nothing|${OFF}|${MEETING}|work|class|crazy|hectic|chaos|tight)`,
  `\\b(?:${MEETING}|work(?!\\s?outs?\\b|ing\\sout\\b)|class(?:es)?|school|shifts?|kids|flight|office|dentist|doctor|physio|haircut)\\b[^,;]*${AT}`, `\\bI\\s(?:\\w+\\s)?(?:(?:finish|start(?!\\swith)|leave|wake\\sup|get\\s(?:off|up|home|back)|come\\shome)\\b[^,;]*${AT}|${CAN})`,
  `\\bI(?:['’]ve|\\shave)(?:\\s(?:got|only))*\\s(?:time|(?:an?|one|two|three|half\\san|\\d+)\\s(?:free\\s|spare\\s)?(?:hours?|minutes|min))\\b[^,;]*${AT}`, `^\\W*(?:busy|free|off|working|booked|home|away|no\\stime)\\b[^,;]*${AT}`,
  "^\\W*(?:after|before|from|between|until|around)\\s\\d[^,;]*\\b(?:is|works?|suits?|best|fine|good)\\b");
/** "I wake up at 7" does not say that there are no meetings. */
const MEETS = any(`\\b(?:${MEETING}|events?|calendar|schedule|agenda)\\b`), TELLS_OF_DAY = any(`\\b(?:${MEETING}|events?|calendar|schedule|agenda|free|busy|off|booked|packed|nothing|empty|clear|open|quiet|crazy|hectic|work|office|school|class(?:es)?|shifts?|dentist|doctor|no\\stime)\\b`);
const ASKED = /^\W*(?:and\s|but\s|so\s)?(?:do|does|did|is|are|am|was|can|could|should|will|when|if|what|how|would)\b/i;
const tells = (text: string) => sentences(text).flatMap(told).filter((part) => !ASKED.test(part) && says(part, TELLS));

const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;
/** "How was my training?" is a question of its own, and "how about 9?" goes on with the last one. */
const OWN_QUESTION = /^\W*(?:how(?! about)|what(?! about| if)|who|why|where|(?:is|are) (?:my|the)|was|were|did)\b/i;
/** Do they ask about their time, now or in the question that this one goes on with? */
export const asksTime = ({ said, before }: FreeTalk) => ASKS_TIME.test(said) || (words(said) <= 8 && !FOOD.test(said) && !OWN_QUESTION.test(said) && ASKS_TIME.test(before.filter((m) => m.role === "user").at(-1)?.content ?? ""));
/** "At 17:00, after your last meeting", and nobody spoke of a meeting. */
const YOUR_MEETING = any(`\\b(?:before|after|between|around|until|till)\\syour\\s(?:\\w+\\s)?${MEETING}\\b`, `\\byour\\s(?:\\w+\\s)?${MEETING}\\s(?:is|are|starts?|ends?|finish(?:es)?|runs?)\\b`), A_MEETING = any(`\\b${MEETING}\\b`), I_LOOKED = /^\W*(?:and\s|so\s)?I(?:['’]ve|\shave|\sjust)*\s(?:looked|checked)\W*$/i;
/** What can matter for their health always stays. */
const MEDICAL = /\b(?:pain\w*|hurts?|sore|injur\w*|fever|ill|sick|symptoms?|dizz\w*|concussion|surgery|pregnan\w*|heal(?:s|ed|ing)?|recover\w*|medic\w*|(?:your|a|the)\s(?:doctor|physio|surgeon|midwife)\s(?:says?|clears?|tells?|agrees?|has|is\shappy|gives?))\b/i;
/** The parts of a sentence that say when they are busy or free, and that nobody can know. `loose`: also what can be about the plan of this app. */
function madeUp(sentence: string, talk: FreeTalk, loose = false): string[] {
  const asked = ASKS.test(talk.said), time = asksTime(talk) || (loose && CAN_I.test(talk.said));
  const spoke = [talk.said, ...talk.before.flatMap((m) => m.role === "user" ? [m.content] : [])].some((theirs) => A_MEETING.test(theirs));
  return told(sentence).filter((part) => {
    if (talk.state === "off" && !asked && !/\bcalendar\b/i.test(part) && !(!spoke && says(part, YOUR_MEETING))) return false;
    const plan = ofApp(part, sentence);
    if (ONCE_YOU.test(sentence)) return false;
    if (MEDICAL.test(/\boff\b/i.test(part) ? sentence : part) && !A_MEETING.test(part) && !/\bcalendar\b/i.test(part)) return false;
    return (says(part, time || loose ? CLAIMS : ALWAYS) || (!spoke && says(part, YOUR_MEETING)) || (I_LOOKED.test(part) && /\bcalendar\b/i.test(talk.said)) || (!plan && ((time && says(part, OPENINGS)) || says(part, asked ? YOU_ARE : YOU_THEN) || (time && says(part, YOU_COULD)) || (asked && says(part, LISTS)) || (time && (asked || loose || /\bcalendar\b/i.test(sentence)) && says(part, CAN_BE_PLAN))))) && !known(part, talk);
  });
}
/** What they said themselves about their time, now and before. */
const ofThem = ({ said, before }: FreeTalk) => [...tells(said), ...before.flatMap((m) => m.role === "user" ? tells(m.content) : [])];
/** What a reply that passed this check said about it. */
const ofUs = ({ before }: FreeTalk) => before.flatMap((m) => m.role === "user" ? [] : sentences(m.content).flatMap(told).filter((part) => says(part, CLAIMS) || says(part, OPENINGS) || says(part, CAN_BE_PLAN) || says(part, YOU_THEN) || says(part, LISTS)));
/** It was read, they said it themselves, or a reply that passed this check said it. */
function known(part: string, talk: FreeTalk): boolean {
  const { read, today, said } = talk, named = daysOf(part, today), seen = read.map((date) => new Date(`${date}T12:00:00Z`).getUTCDay());
  if (read.length && [...named].every((day) => day === WEEK ? read.length >= 5 : day === NEXT ? read.length > 1 : seen.includes(day))) return true;
  const asked = daysOf(tells(said).reduce((text, mine) => text.replace(mine, " "), said), today), days = named.size ? named : asked;
  const same = (from: Set<number>) => !days.size || from.has(WEEK) || [...from].some((day) => days.has(day)), about = (theirs: string) => !MEETS.test(part) || TELLS_OF_DAY.test(theirs);
  return ofThem(talk).some((mine) => { const from = daysOf(mine, today); return about(mine) && (!from.size || same(from)); })
    || ofUs(talk).some((theirs) => { const from = daysOf(theirs, today); return same(from.size ? from : daysOf("today", today)); });
}
const NAMES_TIME = any(`\\b(?:${DAY}|${PART}|noon|midday)\\b`, "\\b\\d{1,2}(?:[:.]\\d\\d)?\\b(?!\\s?(?:g|kg|km|kcal|min(?:ute)?s?|sets?|reps?|%|x)\\b)");
/** "When is my next workout?" and "when am I supposed to run?" ask for the plan of this app. */
const ASKS_PLAN = any(`\\b(?:when|what\\stime|which\\sday)(?:['’]?s|\\sis|\\sare)\\smy\\s(?:\\w+\\s){0,2}?${TRAINS}\\b`, "\\b(?:when|what\\stime|which\\sday)\\s(?:am\\sI\\ssupposed\\sto|do\\sI\\s(?:\\w+\\s){1,2}(?:next|again))\\b");
/** They ask about their time and their calendar can be read, but the answer names a time without a look. */
const guessesTime = (text: string, talk: FreeTalk): boolean => talk.state === "connected" && !talk.read.length && asksTime(talk) && !ASKS_PLAN.test(talk.said) && NAMES_TIME.test(text) && !text.trim().endsWith("?") && !SAYS_SO.test(text) && !ofThem(talk).length && !ofUs(talk).length;

/** "Your calendar shows a block from 9 to 10:30": what is in there of their own. */
export const saysTheirDay = (part: string): boolean => says(part, CLAIMS);
/** "Yes!" or "At 9." to such a question, and nobody looked. */
const GUESS = /\b(?:(?:both|all|most|some|none) of (?:them|it)|packed|booked|quiet|light|starts?|ends?|begins?|no|nope|not|at all|nothing|none|works?|fits?|fine|good|go for it|have|any|do|does|don['’]?t|doesn['’]?t|whole|completely|entirely|totally|mostly|pretty|wide|(?:after|before|until|till|around) (?:lunch|breakfast|dinner|work)|an hour|all|day|clear|very|free|empty|open|busy|full|after|before|between|around|only)\b/gi;
function onlyGuess(text: string, talk: FreeTalk): boolean {
  const answer = sentences(talk.line ? text.replace(talk.line, " ") : text);
  return answer.length > 0 && ASKS_DAY.test(talk.said) && !talk.read.length && !ofThem(talk).length && !ofUs(talk).length && answer.every((said) => bare(said.replace(GUESS, "")));
}
export const claimsFree = (text: string, talk: FreeTalk) => onlyGuess(text, talk) || sentences(text).some((said) => madeUp(said, talk).length > 0);
/** A question for their day, and an answer that does not say that nobody looked: whatever words it uses, it is worth one more try. "Do I have plans tomorrow?" can be about the plan of this app. */
const OF_CALENDAR = any(`\\b(?:calendar|agenda|${MEETING}|events?|free|busy|available|booked|gaps?|slots?)\\b`);
/** "Do I have a break tomorrow?", "is my lunch break free?", "which morning is free?" can be about the plan too: they are only worth one more try. */
const ALSO_DAY = any(`\\b(?:(?:is|are)\\sthere|(?:do|will)\\sI\\s(?:have|get)|have\\sI\\sgot|when(?:['’]?s|\\sis))\\s(?:(?:an?|any|some|my|the)\\s)?(?:\\w+\\s)?(?:holes?|breaks?|breathers?|openings?)\\b[^.?!]*\\b(?:${DAY}|${PART}|schedule|agenda)\\b`,
  `\\b(?:is|are)\\smy\\s(?:\\w+\\s){0,2}?(?:breaks?|hours?|slots?)\\b[^.?!]*\\b${OPEN}`, "\\b(?:(?:in|on|check|at|does|is)\\smy\\s(?:agenda|diary))\\b", `\\b(?:which|what)\\s(?:${PART}|${DAY}|days|hours?|times?|slots?)\\s(?:is|are)\\s(?:\\w+\\s)?${OPEN}`, "^\\W*(?:and\\s)?(?:got\\s)?any\\s(?:\\w+\\s)?(?:gaps?|holes?|openings?|(?:free|spare|open|quiet)\\s\\w+)\\b",
  `\\bwhat(?:['’]?s|\\sis|\\sdo\\sI\\shave|\\shave\\sI\\sgot)\\sgoing\\son\\b[^.?!]*\\b${A_DAY}\\b`, `^\\W*(?:and\\s)?(?:is\\sthere\\s)?anything\\s(?:(?:going|happening|planned)\\s)?(?:on\\s)?(?:${DAY}|${PART})\\b`, `\\bhow(?:['’]?s|\\sis|\\sdoes)\\smy\\s(?:${DAY}|${PART}|schedule)\\s(?:look|looking|shaping\\sup)\\b`);
/** "Is 5 pm OK for the gym?" and "you have nothing then": who says so? "You have nothing logged" and "nothing left to eat" are about the app. */
const NOTHING_ON = any("\\byou(?:['’]ve|\\shave)?(?:\\sgot)?\\s(?:nothing|no\\s(?:other\\s)?plans)\\b(?!\\s(?:to|left|logged|but|like|wrong|against|in\\s(?:the|this|your)\\s(?:app|plan))\\b)", "\\b(?:nothing(?:['’]s|\\sis|\\selse\\sis)|there(?:['’]s|\\sis)\\snothing)\\s(?:planned|booked|scheduled|on|then|at|in\\sthe\\sway)\\b");
const A_TIME = any(`\\b${A_DAY}\\b`);
const saysNothingOn = (text: string, talk: FreeTalk) => sentences(text).flatMap(told).some((part) => says(part, NOTHING_ON) && !ofApp(part, text) && (asksTime(talk) || A_TIME.test(talk.said)));
/** "Two meetings and the dentist" to "what have I got tomorrow?": nobody spoke of a meeting. */
const MEETINGS = /\bmeetings?\b/i;
const ofNobody = (text: string, { said, before }: FreeTalk) => MEETINGS.test(text) && ![said, ...before.map((m) => m.content)].some((theirs) => A_MEETING.test(theirs));
const unseen = (text: string, talk: FreeTalk): boolean => (ofNobody(text, talk) || (talk.state !== "off" && saysNothingOn(text, talk)) || ((ASKS_DAY.test(talk.said) || (talk.state !== "off" && ALSO_DAY.test(talk.said))) && (OF_CALENDAR.test(talk.said) || !OF_APP.test(text)))) && !talk.read.length && !SAYS_SO.test(text) && !text.trim().endsWith("?") && !ofThem(talk).length && !ofUs(talk).length;
/** Worth one more try, and then the answer stays. */
export const doubtsFree = (text: string, talk: FreeTalk) => guessesTime(text, talk) || unseen(text, talk) || sentences(text).some((said) => madeUp(said, talk, true).length > 0);
const NOT_THERE = "\\b(?:cannot|can['’]?t|could\\snot|couldn['’]?t|did\\snot|didn['’]?t|unable|not|no|unavailable|unreadable|down)\\b";
const SAYS_SO = any(`${NOT_THERE}[^.?!]*\\bcalendar\\b`, `\\bcalendar\\b[^.?!]*${NOT_THERE}`);
/** "One event, 9 to 10:30": without the event the times say nothing. */
const ONLY_TIMES = /^(?:(?:from|to|until|till|between|and|at|[ap]m|\d[\d:.]*)\b|[\s,;:.–—-])+$/i;
/** "Call 911 now." stands before all else. */
const URGENT = /\b(?:call|dial|ring|go to)\b[^.?!]*\b(?:911|112|999|988|ambulance|emergency)\b(?![^.?!]*\b(?:if|when)\b)/i;
/** The advice stays, and the first thing that nobody knows becomes what is true. When nothing is wrong (they asked about their time, and the look failed), what is true comes first. */
export function withoutFree(text: string, talk: FreeTalk): string {
  if (onlyGuess(text, talk)) return `${talk.line ? `${talk.line} ` : ""}${NOT_SEEN[talk.state]}.`;
  const line = talk.read.length ? "I did not see that day in your calendar" : NOT_SEEN[talk.state], itself = sentences(text).some((part) => SAYS_SO.test(part) && !madeUp(part, talk).length); let done = false;
  const kept = sentences(text).flatMap((part) => {
    const wrong = madeUp(part, talk); if (!wrong.length) return [part];
    const rest = clauses(part).filter((bit) => !wrong.includes(bit) && !I_LOOKED.test(bit)).join(" ").replace(/^(?:(?:and|but|so|then|which means|that means)\s)+/i, "");
    const left = /\w\s+\w/.test(rest) && !ONLY_TIMES.test(rest) ? rest.replace(/[\s,;:–—]+$/, "") : "", first = !done; done = true;
    if (!first) return left ? [`${left.charAt(0).toUpperCase()}${left.slice(1)}`] : [];
    if (itself) return left ? [`Check it first: ${left.charAt(0).toLowerCase()}${left.slice(1)}`] : [];
    return [`${line}${left ? `, so check it first: ${left.charAt(0).toLowerCase()}${left.slice(1)}` : "."}`];
  }).join(" ");
  if (SAYS_SO.test(kept)) return kept;
  return URGENT.test(kept) ? `${kept} ${line}.` : `${line}. ${kept}`;
}
