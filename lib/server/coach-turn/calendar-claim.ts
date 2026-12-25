import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";

/** What a reply says about their calendar. The app cannot write in one, so "I put it in your calendar" is never true: only their tap on a card does that. */
export const CALENDAR_READY = "It is on the card: nothing is in your calendar until you add it with a tap.";
export const NOT_IN_CALENDAR = "I have not put anything in your calendar: tell me what, the day and the time, and you get a card that adds it with a tap.";
/** With events on a card further up. */
export const ON_CALENDAR_CARD = "It is on the card further up: only your tap puts it in your calendar, and I cannot see if it is in there.";
/** "Make it 8" or "take it out again", and no new card. */
export const CANNOT_CHANGE = "I cannot change or delete what is in your calendar, so do that there: tell me the new day and time, and you get a new card.";
export const NO_REMINDER = "I cannot remind you myself, but your calendar can: tell me the day and the time, and you get a card that adds it with a tap.";
export const CALENDAR_CORRECTION = "SYSTEM: You cannot write in a calendar, change what is in it or send a reminder, and this turn made no card for one. If they want something in their calendar, a reminder or another time, call calendar_card, or ask for the day or the time that is missing. If they asked something else, answer that, and do not say that something is in their calendar.";
const OUR_LINES = [CALENDAR_READY, NOT_IN_CALENDAR, ON_CALENDAR_CARD, CANNOT_CHANGE, NO_REMINDER];

const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const OWN = "(?:(?:my|your|the|our)\\s)?(?:(?!training|meals?|workout|app)[\\w'’-]+\\s){0,2}?(?:calendars?|agenda|gcal|ical|google\\scal)\\b(?!\\s(?:day|week|page|view|tab)\\b)";
const IN_IT = `\\b(?:in|into|on|onto|to)\\s${OWN}`, OUT_OF_IT = `\\b(?:from|off|out\\sof)\\s${OWN}`, HERE = any(IN_IT);
const NOW = "(?:\\s(?:now|already|just|also|all|both|successfully|(?:gone|went) ahead and))*";
const DID = "(?:put|added|saved|scheduled|booked|blocked|created|made(?!\\ssure)|set|entered|placed|moved|changed|updated|removed|deleted|cancell?ed|sent|synced|pushed|dropped|popped|logged|noted|written|wrote|marked|penciled|pencilled)\\b(?!\\sup\\b)";
const ME = `\\b(?:I|we)(?:['’]ve|\\shave|\\sdid)?${NOW}\\s`;
const AN_EVENT = "\\bcalendar\\s(?:event|invite|invitation|entry|entries|events|reminder|reminders|block|blocks|appointment)\\b";
/** The rest of one part: "I moved lunch because of what is in your calendar" says nothing about writing in it. */
const REST = "(?:(?!\\b(?:around|between|because|since|when|where|while|if|until|once|what|fit|suit|match|meetings?|look|check)\\b).)*";
/** The coach says that it did it, or will. */
const I_WROTE = any(`${ME}${DID}${REST}(?:${IN_IT}|${OUT_OF_IT}|${AN_EVENT}|\\binvite\\b)`, `\\b(?:I['’]m|I am|we['’]re|I['’]ll|I will|let me)\\s(?:\\w+\\s)?(?:put|add|sav|schedul|book|block|creat|mak|sett?|plac|mov|send|sync|remov|delet|chang)\\w*\\b${REST}(?:${IN_IT}|${OUT_OF_IT}|${AN_EVENT})`,
  `^\\W*(?:now\\s|just\\s|successfully\\s)?(?:added|saved|scheduled|booked|blocked|entered|placed|synced|sent|noted|logged|removed|deleted)\\b${REST}(?:${IN_IT}|${OUT_OF_IT})`);
/** Something is in there, whatever it is called: "Easy run is in your calendar", "you will see it in your calendar", "your calendar has your run". */
const IT_HAS = any(IN_IT, `(?:^\\W*|\\b(?:your|the)\\s(?:[\\w'’-]+\\s){0,2}?)calendars?(?:\\s(?:now\\s|already\\s)?(?:has|have|shows?|holds?|contains?|includes?)|(?:\\s(?:is|has been)|['’]s)?\\s(?:now\\s|all\\s)*(?:updated|set|synced|up to date|ready|done))\\b`, `${AN_EVENT}\\s(?:(?:is|are|has been|was)\\s)?(?:now\\s)?(?:created|sent|set|ready|made|added|in there)\\b`);
const THERE = /^\W*(?:it|they|that)(?:['’](?:s|re)|\s(?:is|are))\s(?:all\s|already\s|now\s)*(?:in\s)?there\b/i;
const I_REMIND = any("\\bI(?:['’]ll|\\swill|\\sam going to|['’]m going to)\\s(?:\\w+\\s)?(?:remind|ping|nudge|notify|alert|wake|buzz)\\syou\\b(?!\\s(?:that|why|of what)\\b)", `${ME}(?:set|added|created|made|scheduled|put)\\b[^.?!]*\\breminders?\\b`, "^\\W*(?:your\\s|the\\s|a\\s)?reminders?\\s(?:is\\s|are\\s|has been\\s)?(?:now\\s)?(?:set|added|on|scheduled|created|ready)\\b",
  "\\byou(?:['’]ll|\\swill)\\s(?:get|receive|have)\\sa\\s(?:reminder|notification|nudge|ping|buzz)\\b", "\\byour\\s(?:phone|watch)\\swill\\s(?:remind|buzz|ping|notify)\\b");
/** What is no claim, although it names their calendar: what they can do, what other people put there, how full it is, and the calendar of the app. */
const TO_THEM = /^\W*(?:(?:then|and|now|just|first|also|please|or|so|but|yes|sure|ok(?:ay)?)\W+)*(?:add|put|look|open|check|tap|press|keep|use|go|see|pick|leave|make|set(?!\s(?:for|in|up|and)\b)|tell|ask|choose|find|connect|say|give|write|export|share|copy|enter|create|try|plan|let(?!\sme)|have a look|to (?:put|add|save|see|get|have))\b|\byou\s(?:can|could|may|might|should|need|have to|want|must|do not|don['’]t)\b(?!\s(?:now\s|already\s|also\s)?(?:see|find)\b)|\bI\s(?:can|could|would|may|might)\b|\bI['’]d\b|\b(?:shall|should) I\b|\bwant me to\b|\b(?:tap|card|cards|button)\b|\bthat (?:adds|puts|goes)\b/i;
const OTHERS = /\b(?:meetings?|appointments?|dentist|people|many|others?|busy|gaps?|you said|you told me|I(?:['’](?:ll|ve|m))?\s(?:\w+\s){0,2}?(?:look|looking|looked|check|checked|see|saw|read)|(?:free|open|empty|spare|full|quiet)\s(?:hours?|slots?|times?|evenings?|days?|mornings?|afternoons?|weeks?|spots?|minutes?|space|room)|(?:is|are|looks|has been|['’]s)\s(?:\w+\s)?(?:free|open|empty|full|clear|packed|quiet))\b/i;
const THE_APP = /\b(?:[Oo]n|[Oo]f|[Ii]n|[Uu]nder)\s(?:the\s)?(?:Today|Settings|Train|Schedule)\b|\b[Oo]pen (?:Today|Settings)\b|\b[Tt]abs?\b|\btop of\b/;
const STARTS_IF = /^\W*(?:(?:but|and|so|then|only)\W+)*(?:once|until|before|when|after|if|while|unless|as soon as|whether)\b/i, IF_THEN = /^[^,;]{0,40}\b(?:once|when|if|unless|until|as soon as)\b/i;
const NOT = /\b(?:not|never|nothing|cannot|no|once|until|when|if|unless|who|others?)\b|n['’]t\b/i, DENIES = /\b(?:not|never|nothing|cannot|no|unable)\b|n['’]t\b/i;
const DONE = any(`${ME}${DID}`, "^\\W*(?:(?:it['’]s|it is|that['’]s|that is|they['’]re|they are|you['’]re|you are|consider it|all)\\W+)*(?:now\\s|all\\s|already\\s)*(?:done|set|sorted|added|saved|scheduled|booked|blocked|taken care of|good to go|locked in|removed|deleted|cancell?ed|changed|moved|updated)\\b", "\\b(?:is|are|it['’]s|was|were|has been|have been)\\s(?:now\\s|all\\s|already\\s)*(?:in there|added|scheduled|booked|saved|set|created|sent|locked in|in(?=\\W*$))");
/** "Done, it is at 8 now", "8 it is", "it is off your calendar". */
const CHANGED = any("\\b(?:is|are|it['’]s|starts?)\\s(?:now\\s|all\\s)*(?:at|for|on)\\s(?:\\d|\\w+day|tomorrow|noon)", "\\b(?:moved|changed|shifted|switched|pushed|updated|rescheduled|removed|deleted|cancell?ed|gone)\\b", OUT_OF_IT, "\\bit is\\W*$");

const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);
/** "No problem" denies nothing. */
const plain = (text: string) => text.replace(/\bno (?:problem|worries|doubt|stress)\b/gi, "");
/** A sentence in its parts. A part after "and" belongs to the "once" before it. */
const split = (said: string) => said.split(/(?<=[,;:–—]\s)/).flatMap((piece) => STARTS_IF.test(piece) ? [piece] : piece.split(/\s(?=(?:and|but|so)\s)/));
const says = (part: string, form: RegExp) => { const text = plain(part), claim = form.exec(text); return claim !== null && !NOT.test(text.slice(0, claim.index)) && !STARTS_IF.test(text) && !IF_THEN.test(text.slice(claim.index + claim[0].length)); };
const isThere = (part: string, all: string) => {
  const text = plain(part), at = IT_HAS.exec(text);
  if (THERE.test(text) && any(OWN).test(all) && !STARTS_IF.test(all)) return true;
  return at !== null && !/\?\W*$/.test(all) && !DENIES.test(text) && !STARTS_IF.test(text) && !/\b(?:once|if|when|until|unless|because|what|whether|around)\b/i.test(text.slice(0, at.index)) && !TO_THEM.test(text) && !OTHERS.test(text) && !THE_APP.test(all);
};
const claims = (part: string, all: string) => says(part, I_WROTE) || isThere(part, all);

/** "Put my run in my calendar", "make a calendar event for dinner", "I want my workouts in my calendar". */
const PUTS = "\\b(?:put|add|sav(?:e|ing)|schedul(?:e|ing)|book|block|set|enter|place|send|sync|export|get|mov(?:e|ing)|drop|stick|throw|pop|adding|putting|write|note|pencil|make|create)\\b";
const ASK = any(`${PUTS}[^.?!]*${IN_IT}`, `\\b(?:want|need|like|love)\\b${REST}${IN_IT}`, "^\\W*calendar\\b(?!\\s(?:is|was|has|says)\\b)", "\\b(?:put|add)\\s(?:it|this|that|them)\\s(?:to|in|on)\\smy\\scal\\b", `\\b(?:create|make|add|send|set|need|want|get|book)\\b[^.?!]*${AN_EVENT}`, "\\b(?:update|fill)\\s(?:my|the)\\s(?:[\\w'’-]+\\s)?calendar\\b|\\bsync\\b[^.?!]*\\bcalendar\\b");
const REMIND_ME = any("\\bremind me\\s(?:\\w+\\s){0,3}?(?:to|at\\s\\d|in\\s(?:\\d|an?\\b)|every|before)\\b", "\\b(?:set|make|create|add|put|need|want|give me|send me)\\b[^.?!]*\\breminders?\\b");
/** "Schedule my run for tomorrow at 7" can be about their plan in the app: then only a false "Done!" counts. */
const PLANS = /\b(?:schedule|block|book|pencil)\b[^.?!]*\b(?:\d|an? hour|half an hour|tomorrow|tonight|today|\w+day|morning|noon|afternoon|evening)/i;
/** "How do I add my meals to my calendar?" and "should I?" ask for an answer, not for an event. */
const ASKS_HOW = /^\W*(?:(?:and|so|ok|okay|hey|also|but)\W+)*(?:how(?! about)|should|where|why|what|when|which|who|is it|do I|does)\b/i;
const TOLD = /(?<!\b(?:can|could|may|might|should|do|did|shall|if|when|how)\s)\bI(?:['’]ve|\s(?:have|just|already|did|now))*\s(?:put|added|saved|scheduled|booked|blocked|tapped|moved)\b/i;
const REFUSES = /\b(?:do not|don['’]?t|never|no need to|stop|without)\b(?!\sforget\b)[^.?!,;]*\bcalendar\b/i;
const OFFER = any("\\b(?:put|add|want|shall|should|like|card|save|schedule)\\b[^.?!]*\\bcalendar\\b[^.?!]*\\?");
/** With a card in the chat: "make it 8", "cancel my run", "8 am please", "add dinner at 7 too". */
const CHANGES = any("\\b(?:make|move|change|shift|push|bump|set|switch|put|start)\\s(?:it|that|them|this|(?:my|the)\\s(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+)\\s(?:to\\s|at\\s|for\\s|on\\s|an?\\s)?(?:\\d|\\w+day\\b|tomorrow|earlier|later|longer|shorter|noon|half|hour)", `\\b(?:cancel|delete|remove|undo|reschedule)\\b|\\btake\\b[^.?!]*${OUT_OF_IT}`,
  "^\\W*(?:(?:no|actually|sorry|wait|and|or)\\W+)*(?:at\\s)?\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:am|pm)?\\W*(?:please|instead|then|is better|works better)?\\W*$", "\\badd\\b[^.?!]*\\b(?:too|also|as well)\\b");
/** "Is it in my calendar?", "did you add it?" after a card. */
const IS_IT_IN = any(`(?<!\\b(?:what|which|when|where|how|why|who)(?:\\s\\w+)?\\s)\\b(?:is|are|was|were|has|have|did|does)\\s(?:it|that|this|they|these|everything|you|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+)${NOW}(?:\\s(?:been|get|go|put|add|save|schedule|book|block|${DID})){0,2}(?:\\s(?:it|that|this|them|everything|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+))?\\s(?:in|into|on|onto|to)\\s${OWN}`);
const DID_IT = /^\W*(?:(?:so|and|ok|okay|wait|oh)\W+)*(?:(?:did|have) you\b|(?:is|are) (?:it|they) (?:in|on|there|added|done|saved|scheduled|booked)\b|(?:did|has) it\b|(?:added|done|in there|saved|booked|scheduled)\W*\?)/i;
const YES = /^\W*(?:yes|yep|yeah|yup|sure|of course|absolutely|correct|it (?:is|did|has|was|does)|I did|they are)\b/i;
const GO = /^\W*(?:yes|yep|yeah|sure|ok(?:ay)?|please|go|do (?:it|that)|perfect|great|sounds good|looks good)\b/i;
/** The answer asks for the event, the day or the time that is missing, not "anything else today?" or "what do you want to eat?". */
const ASKS_BACK = any("\\b(?:(?:what|which)\\s(?:\\w+\\s)?(?:day|days|date|time|times|hour|one|event|workout|run|meal|calendar)|when|how\\s(?:long|many\\sminutes))\\b[^.!?]*\\?", "\\b(?:right|correct|ok(?:ay)?|good|works?|better|instead)\\?", "\\b(?:shall|should|do|does|is|would|and|at|for|or|tomorrow|today)\\b[^.!?]*(?:\\b\\d|\\b(?:tomorrow|\\w+day|morning|evening|start|minutes|long)\\b)[^.!?]*\\?",
  "^\\W*(?:(?:yes|sure|ok(?:ay)?|just|then|first|please|and|so)\\W+)*(?:tell me|give me|pick|choose|I need|say)\\b[^.!?]*\\b(?:day|days|date|dates|time|times|when|long|later|which|what)\\b");
const NO_EVENT = /\b(?:else|eat|eating|sleep|feel|food|snack|drink|weigh)\b/i;
const asksBack = (text: string) => sentences(text).some((said) => ASKS_BACK.test(said) && !NO_EVENT.test(said) && !/^\W*(?:locked|done|all set|see you)\b/i.test(said));

/** What they say now, what the coach said before that, if the chat has a card with events already, and if this turn did something else for them. */
export type CalendarTalk = { said: string; before?: string | null; card?: boolean; acted?: boolean };
const afterOurs = ({ before }: CalendarTalk) => OUR_LINES.some((line) => before?.includes(line));
/** One of their sentences asks for it, and the part about the calendar does not say that they did it themselves, or do not want it. */
const wants = (text: string, form: RegExp) => sentences(text).some((said) => form.test(said) && !ASKS_HOW.test(said) && !said.split(/[,;]\s/).some((part) => /calendar|remind/i.test(part) && (TOLD.test(part) || REFUSES.test(part))));
const wantsEvent = (talk: CalendarTalk): boolean => wants(talk.said, ASK) || (GO.test(talk.said) && words(talk.said) <= 6 && (OFFER.test(talk.before ?? "") || [NOT_IN_CALENDAR, NO_REMINDER].some((line) => talk.before?.includes(line))));
const wantsChange = (talk: CalendarTalk) => !talk.acted && (talk.card === true || any(OUT_OF_IT).test(talk.said)) && wants(talk.said, CHANGES);
export const asksForEvent = (talk: CalendarTalk): boolean => wantsEvent(talk) || wants(talk.said, REMIND_ME);
const asksIfIn = (talk: CalendarTalk) => IS_IT_IN.test(talk.said) || (afterOurs(talk) && DID_IT.test(talk.said));
/** No card came with this reply. The line that is true when it says something else, or when they asked for something and get neither a card nor a question. */
export function calendarLine(text: string, talk: CalendarTalk): string | null {
  const all = sentences(text), some = (form: RegExp) => all.some((said) => split(said).some((part) => says(part, form)));
  const back = asksBack(text), denied = DENIES.test(plain(text)), further = talk.card ? ON_CALENDAR_CARD : NOT_IN_CALENDAR;
  if (wantsChange(talk) && (some(DONE) || some(CHANGED) || some(I_WROTE) || (afterOurs(talk) && !back && !denied))) return CANNOT_CHANGE;
  if (some(I_REMIND)) return NO_REMINDER;
  if (all.some((said) => split(said).some((part) => claims(part, said)))) return further;
  if (asksIfIn(talk) && (!denied || all.some((said) => YES.test(said)) || some(DONE))) return further;
  if (wants(talk.said, REMIND_ME) && !talk.acted && (some(DONE) || (!back && !denied))) return NO_REMINDER;
  if (wantsEvent(talk) && (!back || some(DONE))) return further;
  return !talk.acted && wants(talk.said, PLANS) && some(DONE) ? further : null;
}

/** A sentence that can matter for their health always stays. */
const CARE = new RegExp(`\\b(?:${["doctors?|GP|physician|pharmacist|clinician|dietitian|midwife|nurse|therapist|physio\\w*|care team|hospital|clinic|emergency|ambulance|911|112|999|medic\\w*|surgery|label|vaccine", "allerg\\w*|intoleran\\w*|(?:pea)?nuts?|gluten|wheat|milk|dairy|lactose|eggs?|soya?|shellfish|fish|sesame|rules?",
  "pain\\w*|hurts?|symptoms?|dizz\\w*|faint\\w*|light-?\\s?headed|shak(?:y|ing)|weak|sore|aches?|aching|sick|ill|fever|rash|infect\\w*|swell\\w*|swollen|bleed\\w*|blood|sugar|glucose|insulin|carbs|sensor|inhaler|asthma|epipen|pressure|heart|chest|breath\\w*|kidneys?|liver|pregnan\\w*|breastfeed\\w*|postpartum|injur\\w*|knees?|ankles?|hips?|shoulders?|hamstrings?|calf|calves|achilles|rest|sleep|water|juice|drink|fast(?:ing)?",
  "dos(?:e|es|age|ing)|overdos\\w*|mg|pills?|tablets?|too (?:much|many|high|hard|soon)|at most|at least|danger\\w*|harm\\w*|risk\\w*|poison\\w*|toxic|unsafe|safe(?:ly|ty)?|careful\\w*|caution|warn\\w*|clash\\w*|interact\\w*|not|never|avoid|stop|no"].join("|")})\\b|n['’]t\\b`, "i");
/** Advice, health or not: "Go easy on it", "Bring a friend", "With your bag packed, start slowly". */
const ADVICE = /^\W*(?:(?:and|so|but|then|also|please|just|first|always)\b\W*)*(?:have|take|eat|drink|go|keep|use|walk|start|ask|call|talk|carry|bring|warm|rest|stretch|wear|run|slow|skip|check|measure|wait|try|do|make|give|get|let|listen|add|pack|hold|put|sit|lie|tell|focus|aim|leave|cool|breathe|count|remember|with your|if you|when you|before you|after you)\b/i;
const ABOUT = /\bcalendar\b|\b(?:put|add|schedule|book|block|save|make)\s(?:it|that|this|them|one|an? event)\b/i;
const FILLER = /^\W*(?:(?:please|pls|thanks?(?: you)?|thx|now|ok(?:ay)?|yes|yeah|sure|and|also|too|then|for me|me|can you|could you|at|on|for|from|to|till|until|this|next|every|the|\d[\d:.]*|am|pm|min(?:ute)?s?|hours?|h|\w+day|tomorrow|tonight|morning|afternoon|evening|noon|week)\b\W*)*$/i;
const ABOUT_CARD = /\b(?:cards?|buttons?)\b|\btap (?:it|on|add|save|the (?:card|button|google|apple)|below|above|to (?:add|save|put))\b/i;
const upper = (text: string) => {
  const said = text.replace(/\s+/g, " ").trim().replace(/^(?:and|but|so)\s/i, "").replace(/[\s,;:–—.]+$/, "");
  return said && `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[!?]$/.test(said) ? "" : "."}`;
};
const I_DID_IT = any(`^.*?${ME}${DID}`, "^.*?\\b(?:I['’]ll|I will|let me)\\s(?:\\w+\\s)?(?:put|add|save|schedule|book|block|make|create|set)\\b", "^\\W*(?:(?:done|ok(?:ay)?|yes|sure|and|so|but|it['’]s|it is|you['’]re|you are)\\W+)*(?:all\\s|now\\s)?(?:added|saved|scheduled|booked|blocked|noted|set)\\b");
/** "I put a walk in your calendar because of your fever" has a reason that they need: "My plan is a walk because of your fever." */
function asPlan(part: string): string {
  const said = part.replace(HERE, ""), plan = said.replace(I_DID_IT, "").trim().replace(/^(?:it|that|them|these|those)\b/i, "this");
  return I_DID_IT.test(said) ? upper(`My plan is ${/^(?:for|at|on|because|with|to|so|if|once|only)\b/i.test(plan) ? "this " : ""}${plan}`) : upper(said);
}
/** `line` is what is true, and it comes first. After it stays what they asked besides, and all that can matter for their health. */
export function besideCalendar(text: string, talk: CalendarTalk, line: string): string {
  const change = wantsChange(talk), asked = asksForEvent(talk) || asksIfIn(talk) || change || line === NO_REMINDER || (!talk.acted && wants(talk.said, PLANS)), card = line === CALENDAR_READY;
  const other = talk.said.split(/[.!?,;\n]+|\band\b/).some((part) => ![ABOUT, IS_IT_IN, DID_IT, FILLER, REMIND_ME, PLANS, ...(change ? [CHANGES] : [])].some((form) => form.test(part)));
  /** "I added milk" is true when the turn did that. "Done!" alone says too much. */
  const isDone = (part: string) => (asked || card) && (says(part, DONE) || (change && says(part, CHANGED))) && !(talk.acted && (words(part) > 3 || /\bI\b/.test(part)));
  const kept = sentences(text).filter((said) => !OUR_LINES.includes(said)).flatMap((said) => {
    const isClaim = (part: string) => claims(part, said) || says(part, I_REMIND) || isDone(part) || (asked && YES.test(part) && words(part) < 5);
    const parts = split(said), untrue = parts.filter(isClaim);
    if (untrue.length) {
      const left = parts.filter((part) => !isClaim(part)).join(" "), reasons = untrue.filter((part) => CARE.test(plain(part))).map(asPlan);
      // They asked something else: "your run is in your calendar at 7" still says when it is.
      const facts = asked || reasons.length ? [] : untrue.filter((part) => HERE.test(part) && !/\b(?:see|find)\b/i.test(part) && !says(part, I_WROTE) && !says(part, I_REMIND) && /\d|\b(?:tomorrow|today|tonight|\w+day)\b/i.test(part)).map((part) => upper(part.replace(HERE, talk.card || card ? "on the card" : "")));
      return [...facts, ...reasons, ...(CARE.test(left) || (words(left) > 2 && (other || (ADVICE.test(left) && !ABOUT.test(left)))) ? [upper(left)] : [])];
    }
    if (CARE.test(said)) return [said];
    return ABOUT_CARD.test(said) || (asked && !card && !other && !split(said).some((part) => ADVICE.test(part))) ? [] : [said];
  });
  // A reply holds this many sentences. When there are more, the last ones that are not about their health go.
  for (let i = kept.length - 1; kept.length > REPLY_MAX_SENTENCES - 1 && i >= 0; i -= 1) if (!CARE.test(kept[i])) kept.splice(i, 1);
  return [line, ...kept.slice(0, REPLY_MAX_SENTENCES - 1)].join(" ");
}
