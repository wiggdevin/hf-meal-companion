import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";

/** What a reply says about their calendar. The app cannot write in one, so "I put it in your calendar" is never true: only their tap on a card does that. */
export const CALENDAR_READY = "It is on the card: nothing is in your calendar until you add it with a tap.";
export const NOT_IN_CALENDAR = "I have not put anything in your calendar: tell me what, the day and the time, and you get a card that adds it with a tap.";
/** With events on a card further up. */
export const ON_CALENDAR_CARD = "It is on the card further up: only your tap puts it in your calendar, and I cannot see if it is in there.";
export const CALENDAR_CORRECTION = "SYSTEM: You cannot write in a calendar, and this turn made no card for one. If they want something in their calendar, call calendar_card, or ask for the day or the time that is missing. If they asked something else, answer that, and do not say that something is in their calendar.";
const OUR_LINES = [CALENDAR_READY, NOT_IN_CALENDAR, ON_CALENDAR_CARD];

const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const OWN = "(?:(?:my|your|the|our)\\s)?(?:(?:google|apple|outlook|phone|work|own)\\s)*calendar\\b";
/** "A free hour in my calendar" is a place to look at, not a place to put something. */
const IN_IT = `(?<!\\b(?:free|busy|open|empty|gaps?|space|room|fits?|time|look|see|is|are|what['’]s)\\s)\\b(?:in|into|on|onto|to)\\s${OWN}`;
/** The rest of one clause: "I moved lunch because of what is in your calendar" says nothing about writing in it. */
const CLAUSE = "(?:(?!\\b(?:after|before|around|between|because|so|since|when|where|while|if|until|once|that\\s(?:is|are|was|were|I|you|we|they|it))\\b)(?:[^.?!,;:]|(?<=\\d)[:.](?=\\d)))*";
const NOW = "(?:\\s(?:now|already|just|also|all|both|successfully|(?:gone|went) ahead and))*";
const DID = "(?:put|added|saved|scheduled|booked|blocked|created|set|entered|placed|moved|changed|updated|removed|deleted|cancell?ed|sent|synced|pushed|dropped|popped)\\b";
const ME = `\\b(?:I|we)(?:['’]ve|\\shave|\\sdid)?${NOW}\\s`;
const CLAIMS = any(`${ME}${DID}${CLAUSE}${IN_IT}`, `\\b(?:I['’]m|I am|we['’]re|I['’]ll|I will|let me)\\s(?:\\w+\\s)?(?:put|add|sav|schedul|book|block|creat|sett?|plac|mov|send|sync)\\w*\\b${CLAUSE}${IN_IT}`,
  `(?:^|\\b(?:now|and|so|but)\\s)\\W*(?:it|this|that|these|they|everything|(?:both|all|each)(?:\\sof\\s(?:it|them|these|those))?|(?:your|the)\\s(?:[\\w'’-]+\\s){0,4}?[\\w-]+)(?:['’](?:s|re)|\\s(?:is|are|has been|have been|got|went|goes))${NOW}(?:\\s${DID})?\\s(?:in|into|on|onto|to)\\s${OWN}`,
  `^\\W*(?:(?:done|ok(?:ay)?|yes|sure|great|perfect|all set)\\W+)*(?:now\\s|just\\s|successfully\\s)?(?:added|saved|scheduled|booked|blocked|entered|placed|synced|sent)\\b${CLAUSE}${IN_IT}`,
  `\\b(?:your|the)\\s(?:google\\s)?calendar\\s(?:now\\s(?:has|shows|holds)|has been|is (?:now |all )?(?:updated|set|synced|up to date))\\b`);
/** They asked for it: then these say that it is done, without the word "calendar". */
const DONE = any(`${ME}${DID}`, "^\\W*(?:(?:done|ok(?:ay)?|yes|sure|great|perfect|it['’]s|it is|you['’]re|you are|consider it)\\W+)*(?:done|set|sorted|added|saved|scheduled|booked|blocked)\\b", "\\b(?:is|are|it['’]s)\\s(?:now\\s|all\\s|already\\s)*(?:in there|added|scheduled|booked|saved|set)\\b");

/** "Put my run in my calendar", "make a calendar event for dinner". */
const ASK = any(`\\b(?:put|add|sav(?:e|ing)|schedul(?:e|ing)|book|block|set|enter|place|send|sync|export|get|mov(?:e|ing)|drop|stick|throw|pop|adding|putting)\\b[^.?!]*${IN_IT}`, "\\b(?:create|make|add|send|set|need|want|get)\\b[^.?!]*\\bcalendar\\s(?:event|invite|invitation|entry|entries|events|reminder|reminders|block|blocks|appointment)\\b");
const TOLD = /(?<!\b(?:can|could|may|might|should|do|did|shall|if|when|how)\s)\bI(?:['’]ve|\s(?:have|just|already|did|now))*\s(?:put|added|saved|scheduled|booked|blocked|tapped|moved)\b/i;
const REFUSES = /\b(?:do not|don['’]?t|never|no need to|stop|without)\b[^.?!,;]*\bcalendar\b/i;
const OFFER = any(`\\b(?:put|add|want|shall|should|like|card|save|schedule)\\b[^.?!]*\\bcalendar\\b[^.?!]*\\?`);
/** "Is it in my calendar?", "did you add it?" after a card. */
const IS_IT_IN = any(`(?<!\\b(?:what|which|when|where|how|why|who)(?:\\s\\w+)?\\s)\\b(?:is|are|was|were|has|have|did|does)\\s(?:it|that|this|they|these|everything|you|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+)${NOW}(?:\\s(?:been|get|go|put|add|save|schedule|book|block|${DID})){0,2}(?:\\s(?:it|that|this|them|everything|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+))?\\s(?:in|into|on|onto|to)\\s${OWN}`);
const DID_IT = /^\W*(?:(?:so|and|ok|okay|wait|oh)\W+)*(?:(?:did|have) you\b|(?:is|are) (?:it|they) (?:in|on|there|added|done|saved|scheduled|booked)\b|(?:did|has) it\b|(?:added|done|in there|saved|booked|scheduled)\W*\?)/i;
const YES = /^\W*(?:yes|yep|yeah|yup|sure|of course|absolutely|correct|it (?:is|did|has|was|does)|I did|they are)\b/i;
const GO = /^\W*(?:yes|yep|yeah|sure|ok(?:ay)?|please|go|do (?:it|that)|perfect|great|sounds good|looks good)\b/i;
/** The answer asks for the day or the time that is missing. */
const ASKS_BACK = /\b(?:what|which|when|how long|is|do|should|shall|would|and)\b[^.!?]*\b(?:day|days|date|time|times|when|long|start|starts|which|calendar|minutes|o['’]clock|am|pm|morning|evening|tomorrow|today)\b[^.!?]*\?|\b(?:right|correct|ok(?:ay)?|good)\?/i;
const NOT = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|who|others?)\b|n['’]t\b/i;
const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);

/** What they say now, what the coach said before that, if the chat has a card with events already, and if this turn did something else for them. */
export type CalendarTalk = { said: string; before?: string | null; card?: boolean; acted?: boolean };
const afterOurs = ({ before }: CalendarTalk) => OUR_LINES.some((line) => before?.includes(line));
/** "No problem" denies nothing. */
const plain = (text: string) => text.replace(/\bno (?:problem|worries|doubt|stress)\b/gi, "");
const DENIES = /\b(?:not|never|nothing|cannot|no|unable)\b|n['’]t\b/i;
const says = (said: string, form: RegExp) => { const text = plain(said), claim = form.exec(text); return claim !== null && !NOT.test(text.slice(0, claim.index)); };
export const asksForEvent = (talk: CalendarTalk): boolean => !TOLD.test(talk.said) && !REFUSES.test(talk.said)
  && (ASK.test(talk.said) || (GO.test(talk.said) && words(talk.said) <= 6 && (OFFER.test(talk.before ?? "") || talk.before?.includes(NOT_IN_CALENDAR) === true)));
const asksIfIn = (talk: CalendarTalk) => IS_IT_IN.test(talk.said) || (afterOurs(talk) && DID_IT.test(talk.said));
/** No card came with this reply. Is it untrue, or did they ask for something in their calendar and get neither a card nor a question? */
export function needsCalendarLine(text: string, talk: CalendarTalk): boolean {
  if (sentences(text).some((said) => says(said, CLAIMS))) return true;
  if (asksIfIn(talk) && (!DENIES.test(plain(text)) || sentences(text).some((said) => YES.test(said) || says(said, DONE)))) return true;
  return asksForEvent(talk) && (!ASKS_BACK.test(text) || sentences(text).some((said) => says(said, DONE)));
}

/** A sentence that can matter for their health always stays. */
const CARE = new RegExp(`\\b(?:${["doctors?|GP|physician|pharmacist|clinician|dietitian|midwife|nurse|hospital|clinic|emergency|ambulance|911|112|999|medic\\w*|surgery|label", "allerg\\w*|intoleran\\w*|(?:pea)?nuts?|gluten|wheat|milk|dairy|lactose|eggs?|soya?|shellfish|fish|sesame|rules?",
  "pain\\w*|hurts?|symptoms?|dizz\\w*|faint\\w*|sick|ill|fever|rash|infect\\w*|swell\\w*|swollen|bleed\\w*|blood|sugar|pressure|heart|chest|breath\\w*|kidneys?|liver|pregnan\\w*|breastfeed\\w*|postpartum|injur\\w*|rest|sleep|water|drink", "dos(?:e|es|age|ing)|overdos\\w*|mg|pills?|tablets?|too (?:much|many|high|hard|soon)|at most|danger\\w*|harm\\w*|risk\\w*|poison\\w*|toxic|unsafe|safe(?:ly|ty)?|careful\\w*|caution|warn\\w*|clash\\w*|interact\\w*|not|never|avoid|stop|no"].join("|")})\\b|n['’]t\\b`, "i");
const ABOUT = /\bcalendar\b|\b(?:put|add|schedule|book|block|save|make)\s(?:it|that|this|them|one|an? event)\b/i;
const FILLER = /^\W*(?:(?:please|pls|thanks?(?: you)?|thx|now|ok(?:ay)?|yes|yeah|sure|and|also|too|then|for me|me|can you|could you|at|on|for|from|to|till|until|this|next|every|the|\d[\d:.]*|am|pm|min(?:ute)?s?|hours?|h|\w+day|tomorrow|tonight|morning|afternoon|evening|noon|week)\b\W*)*$/i;
const ABOUT_CARD = /\b(?:cards?|tap|button)\b/i;
/** `line` is what is true, and it comes first. After it stays what they asked besides, and all that can matter for their health. */
export function besideCalendar(text: string, talk: CalendarTalk, line: string): string {
  const asked = asksForEvent(talk) || asksIfIn(talk), card = line === CALENDAR_READY;
  const other = talk.said.split(/[.!?,;\n]+|\band\b/).some((part) => ![ABOUT, IS_IT_IN, DID_IT, FILLER].some((form) => form.test(part)));
  /** "I added milk" is true when the turn did that. "Done!" alone says too much. */
  const isDone = (part: string) => (asked || card) && says(part, DONE) && !(talk.acted && (words(part) > 3 || /\bI\b/.test(part)));
  const kept = sentences(text).filter((said) => !OUR_LINES.includes(said)).flatMap((said) => {
    const isClaim = (part: string) => says(part, CLAIMS) || isDone(part) || (asked && YES.test(part) && words(part) < 5);
    const left = isClaim(said) ? said.split(/(?<=[,;:–—]\s)|\s(?=(?:and|but)\s)/).filter((part) => !isClaim(part)).join(" ").replace(/\s+/g, " ").replace(/^(?:and|but|so)\s/i, "").replace(/[\s,;:–—.]+$/, "") : said;
    if (left !== said) return CARE.test(left) || (other && words(left) > 2) ? [`${left.charAt(0).toUpperCase()}${left.slice(1)}${/[!?]$/.test(left) ? "" : "."}`] : [];
    if (CARE.test(said)) return [said];
    return ABOUT_CARD.test(said) || (asked && !card && !other) ? [] : [said];
  });
  // A reply holds this many sentences. When there are more, the last ones that are not about their health go.
  for (let i = kept.length - 1; kept.length > REPLY_MAX_SENTENCES - 1 && i >= 0; i -= 1) if (!CARE.test(kept[i])) kept.splice(i, 1);
  return [line, ...kept.slice(0, REPLY_MAX_SENTENCES - 1)].join(" ");
}
