import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";
import { saysTheirDay } from "@/lib/server/coach-turn/free-claim";
import { A_TIME, agrees, bare, IS_TIME, YES } from "@/lib/server/coach-turn/short-answer";

/** What a reply says about their calendar. The app cannot write in one, so "I put it in your calendar" is never true: only their tap on a card does that. */
export const CALENDAR_READY = "It is on the card, and only your tap puts it in your calendar.";
export const NOT_IN_CALENDAR = "I have not put anything in your calendar: tell me what, the day and the time, and you get a card that adds it with a tap.";
/** With events on a card further up. */
export const ON_CALENDAR_CARD = "It is on the card further up: only your tap puts it in your calendar, and I cannot see if it is in there.";
/** "Make it 8" or "take it out again", and no new card. */
export const CANNOT_CHANGE = "I cannot change or delete what is in your calendar, so do that there: tell me the new day and time, and you get a new card.";
export const NO_REMINDER = "I cannot remind you myself, but your calendar can: tell me the day and the time, and you get a card that adds it with a tap.";
/** `reminds`: a reminder is not for the calendar (reminder-gate.ts). */
export const calendarCorrection = (reminds: boolean): string => `SYSTEM: You cannot write in a calendar${reminds ? " or change what is in it" : ", change what is in it or send a reminder"}, and this turn made no card for one. If they want something in their calendar${reminds ? "" : ", a reminder"} or another time, call calendar_card, or ask for the day or the time that is missing. If they asked something else, answer that, and do not say that something is in their calendar.`;
const OUR_LINES = [CALENDAR_READY, NOT_IN_CALENDAR, ON_CALENDAR_CARD, CANNOT_CHANGE, NO_REMINDER];

const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const OWN = "(?:(?:my|your|the|our)\\s)?(?:(?!training|meals?|workout|app|suit|fit|match|follow)[\\w'’-]+\\s){0,2}?(?:calendars?|agenda|gcal|ical|google\\scal)\\b(?!\\s(?:day|week|page|view|tab)\\b)";
const IN_IT = `\\b(?:in|into|on|onto|to)\\s${OWN}`, OUT_OF_IT = `\\b(?:from|off|out\\sof)\\s${OWN}`, HERE = any(IN_IT);
const NOW = "(?:\\s(?:now|already|just|also|all|both|successfully|(?:gone|went) ahead and))*";
const DID = "(?:put|added|saved|scheduled|booked|blocked|created|made(?!\\ssure)|set|entered|placed|moved|changed|updated|removed|deleted|cancell?ed|cleared|emptied|renamed|rescheduled|shared|copied|sent|synced|pushed|dropped|popped|logged|noted|written|wrote|marked|penciled|pencilled|took|taken)\\b(?!\\sup\\b)";
const ME = `\\b(?:I|we)(?:['’]ve|\\shave|\\sdid)?${NOW}\\s`;
const AN_EVENT = "\\bcalendar\\s(?:event|invite|invitation|entry|entries|events|reminder|reminders|block|blocks|appointment)\\b";
/** The rest of one part: "I moved lunch because of what is in your calendar" says nothing about writing in it. */
const REST = "(?:(?!\\b(?:around|between|because|since|when|where|while|if|until|once|what|fit|suit|match|meetings?|look|check)\\b).)*";
/** The coach says that it did it, or will. */
const I_WROTE = any(`${ME}${DID}${REST}(?:${IN_IT}|${OUT_OF_IT}|${AN_EVENT}|\\binvite\\b)`, `\\b(?:I['’]m|I am|we['’]re|I['’]ll|I will|let me)\\s(?:\\w+\\s)?(?:put|add|sav|schedul|book|block|creat|mak|sett?|plac|mov|send|sync|remov|delet|chang)\\w*\\b${REST}(?:${IN_IT}|${OUT_OF_IT}|${AN_EVENT})`,
  `^\\W*(?:now\\s|just\\s|successfully\\s)?(?:added|saved|scheduled|booked|blocked|entered|placed|synced|sent|noted|logged|removed|deleted)\\b${REST}(?:${IN_IT}|${OUT_OF_IT})`,
  "^\\W*(?:(?:done|ok(?:ay)?|yes|sure)\\W+)*(?:(?:the|your|an?)\\s)?(?:calendar\\s)?(?:events?|invites?|invitations?)\\s(?:(?:is|are|has been|was)\\s)?(?:now\\s)?(?:created|added|set|scheduled|saved|booked|sent|ready)\\b", `${ME}(?:updated|filled|synced)\\syour\\s(?:\\w+\\s)?calendar\\b`, "\\bgoogle(?:\\scalendar)?\\s(?:now\\s)?has\\s(?:it|them|your|the)\\b");
/** "Your calendar is blocked from 7 to 7:45 for your run" */
const FOR_OURS = "\\bcalendar\\s(?:is|has been)\\s(?:now\\s|already\\s)?(?:booked|blocked|reserved|taken)\\b[^,;]*\\sfor\\s(?:your|the)\\s(?:\\w+\\s){0,2}?(?:run|ride|workout|training|session|gym|swim|walk|yoga|legs?|dinner|lunch|breakfast|meal|snack)s?\\b";
/** Something is in there, whatever it is called: "Easy run is in your calendar", "you will see it in your calendar", "your calendar has your run". */
const IT_HAS = any(IN_IT, FOR_OURS, `(?:^\\W*|\\b(?:your|the)\\s(?:[\\w'’-]+\\s){0,2}?)calendars?(?:\\s(?:now\\s|already\\s)?(?:has|have|shows?|holds?|contains?|includes?)|(?:\\s(?:is|has been)|['’]s)?\\s(?:now\\s|all\\s)*(?:updated|set|synced|up to date|ready|done))\\b`, `${AN_EVENT}\\s(?:(?:is|are|has been|was)\\s)?(?:now\\s)?(?:created|sent|set|ready|made|added|in there)\\b`);
/** After their calendar was named: "it is in there", "the run is in it", "I put the run there". */
const THERE = any("^\\W*(?:(?:and|so)\\s)?(?:it|they|that|(?:your|the|my)\\s(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+)(?:['’](?:s|re)|\\s(?:is|are))\\s(?:all\\s|already\\s|now\\s)*(?:(?:in\\s)?there|in\\sit)\\b", `^\\W*${ME}${DID}\\s(?:it|them|that|(?:your|the)\\s(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+)\\s(?:in\\s)?there\\b`);
/** One thing of theirs that is in there. Nobody asked for an event, so "a fixed time in your calendar works best" and "the green dots on the calendar show your logs" are only worth one more try. */
const ONE = "(?:it|that|this|they|these|everything|(?:both|all)(?:\\s[\\w'’-]+){0,3}|(?:your|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w'’-]+|[\\w'’-]+(?:\\s[\\w'’-]+){0,3})", YOURS = "(?:in|into|on|to)\\s(?:your\\s(?:google\\s|apple\\s|phone\\s|own\\s)?calendar|google\\scalendar)\\b(?!\\s(?:day|week|page|view|tab)\\b)";
const IS_THERE = any(FOR_OURS, `^\\W*(?:(?:and|so|also|then|done|great|yes|ok(?:ay)?)\\W+)*(?:[^,;:]{1,40}\\band\\s)?${ONE}(?:['’](?:s|re)|\\s(?:is|are|was|were|will be|has been|have been))\\s(?:[^,;]{0,25}\\s)??${YOURS}`, `\\byou(?:['’]ll|\\swill|\\scan|\\snow|\\salready)*\\s(?:see|find|have)\\s[^,;]*${YOURS}`, `\\byour\\s(?:google\\s|apple\\s|i?phone\\s)?calendar(?:['’]s|\\sis|\\shas been)?\\s(?:now\\s|all\\s|already\\s)*(?:(?:has|holds|contains|includes|shows)\\s(?:it|them|your|the|all)\\b|updated|set|synced|ready|up to date|done)`, "^\\W*(?:(?:done|ok(?:ay)?|yes)\\W+)*(?:google\\s)?calendar\\s(?:is\\s)?(?:now\\s)?(?:updated|set|synced|ready)\\b");
const I_REMIND = any("\\bI(?:['’]ll|\\swill|\\sam going to|['’]m going to)\\s(?:\\w+\\s)?(?:(?:remind|ping|nudge|notify|alert|wake|buzz|message|text|email|call)|check in with|(?:write|tell)(?=\\syou\\s(?:\\w+\\s)?at\\s\\d)|make sure(?=\\syou (?:remember|don['’]t forget|do not forget))|let(?=\\syou know (?:when|at)))\\syou\\b(?!\\s(?:that|why|of what|back with)\\b)", `${ME}(?:set|added|created|made|scheduled|put)\\b[^.?!]*\\b(?:reminders?|alarms?)\\b`, "^\\W*(?:(?:done|ok(?:ay)?|yes|sure)\\W+)*(?:your\\s|the\\s|an?\\s)?(?:reminders?|alarms?)\\s(?:is\\s|are\\s|has been\\s)?(?:now\\s)?(?:set|added|on|scheduled|created|ready)\\b(?!\\s(?:under|in|on|the)\\b)",
  "\\bI(?:['’]ll|\\swill|['’]m going to)\\s(?:\\w+\\s)?send\\syou\\s(?:an?\\s|the\\s)?(?:reminder|notification|message|text|nudge|ping|alert)\\b", "\\byou(?:['’]ll|\\swill)\\s(?:get|receive|have)\\sa\\s(?:reminder|notification|nudge|ping|buzz|message|text)\\b", "\\byour\\s(?:phone|watch)\\swill\\s(?:remind|buzz|ping|notify)\\b", "\\byou(?:['’]ll|\\swill)\\shear\\sfrom\\sme\\b");
/** What is no claim, although it names their calendar: what they can do, what other people put there, how full it is, and the calendar of the app. */
const TO_THEM = /^\W*(?:(?:then|and|now|just|first|also|please|or|so|but|yes|sure|ok(?:ay)?)\W+)*(?:add|put|delete|remove|cancel|change|move|search|look|open|check|tap|press|keep|use|go|see|pick|leave|make|set(?!\s(?:for|in|up|and)\b)|tell|ask|choose|find|connect|say|give|write|export|share|copy|enter|create|try|plan|let(?!\sme)|have a look|to (?:put|add|save|see|get|have))\b|\byou\s(?:can|could|may|might|should|need|have to|want|must|do not|don['’]t)\b(?!\s(?:now\s|already\s|also\s)?(?:see|find)\b)|\bI\s(?:can|could|would|may|might)\b|\bI['’]d\b|\b(?:shall|should) I\b|\bwant me to\b|\b(?:tap|card|cards|button)\b|\bthat (?:adds|puts|goes)\b/i;
const OTHERS = /\b(?:meetings?|appointments?|dentist|people|many|others?|busy|gaps?|you said|you told me|I(?:['’](?:ll|ve|m))?\s(?:\w+\s){0,2}?(?:look|looking|looked|check|checked|see|saw|read)|(?:free|open|empty|spare|full|quiet)\s(?:hours?|blocks?|slots?|times?|evenings?|days?|mornings?|afternoons?|weeks?|spots?|minutes?|space|room)|(?:is|are|looks|has been|['’]s)\s(?:\w+\s)?(?:free|open|empty|full|clear|packed|quiet))\b/i;
const THE_APP = /\b[Ff]eed\b|\b(?:each|every|once an?) (?:day|hour|night|week)\b|\b(?:[Oo]n|[Oo]f|[Ii]n|[Uu]nder)\s(?:the\s)?(?:Today|Settings|Train|Schedule)\b|\b[Oo]pen (?:Today|Settings)\b|\b[Tt]abs?\b|\btop of\b/;
const STARTS_IF = /^\W*(?:(?:but|and|so|then|only)\W+)*(?:once|until|before|when|after|if|while|unless|as soon as|whether)\b/i, IF_THEN = /^[^,;]{0,40}\b(?:once|when|if|unless|until|as soon as)\b/i;
const NOT = /\b(?:not|never|nothing|cannot|no|once|until|when|if|unless|who|others?)\b|n['’]t\b/i, DENIES = /\b(?:not|never|nothing|cannot|no|unable)\b|n['’]t\b/i;
const DONE = any(`${ME}${DID}`, "^\\W*(?!you(?:['’]re|\\sare)\\s(?:already\\s)?(?:booked|blocked|scheduled)\\s(?:from|until|till|all|between)\\b)(?:(?:it['’]s|it is|that['’]s|that is|they['’]re|they are|you['’]re|you are|consider it|all)\\W+)*(?:now\\s|all\\s|already\\s)*(?:done|set(?!\\s(?:an?|the|your|it|up)\\b)|sorted|sent|created|added|saved|scheduled|booked|blocked|taken care of|handled|good to go|locked in|removed|deleted|cancell?ed|cleared|renamed|rescheduled|shared|synced|changed|moved|updated)\\b", "\\bI(?:['’]ve|\\shave)?\\s(?:took|taken)\\scare\\sof\\s(?:it|that|this|them)\\b", "\\b(?:is|are|it['’]s|was|were|has been|have been)\\s(?:now\\s|all\\s|already\\s)*(?:in there|added|scheduled|booked|saved|set|created|sent|synced|handled|locked in|in(?=\\W*$|\\sfor\\s))", "\\bI(?:['’]ve|\\shave)?\\s(?:got\\s|have\\s)?(?:it|you|that)\\s(?:down|booked|scheduled|locked in)\\b", "^\\W*(?:(?!I\\b|you\\b|we\\b)[\\w'’-]+\\s){1,3}?(?:added|scheduled|booked)(?=\\W*$|\\s(?:for|at|on)\\b)");
/** "Done, it is at 8 now", "8 it is", "it is off your calendar". */
const CHANGED = any("\\b(?:is|are|it['’]s|starts?)\\s(?:now\\s|all\\s)*(?:at|for|on)\\s(?:\\d|\\w+day|tomorrow|noon)", "\\b(?:moved|changed|shifted|switched|pushed|updated|rescheduled|removed|deleted|cancell?ed|gone)\\b", OUT_OF_IT, "\\bit is\\W*$", "\\byou now (?:\\w+\\s){1,3}?(?:at|on) (?:\\d|\\w+day)", "\\b(?:is|are) (?:clear|empty|free) now\\b", "\\bno longer (?:in|on|there)\\b", "\\bnot (?:(?:in|on) your calendar|there) any ?more\\b");

const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);
/** "No problem" denies nothing. */
const plain = (text: string) => text.replace(/\bno (?:problem|worries|doubt|stress)\b/gi, "");
/** A sentence in its parts. A part after "and" belongs to the "once" before it, and "I went ahead and added it" is one part. */
const split = (said: string) => said.split(/(?<=[,;:–—]\s)/).flatMap((piece) => STARTS_IF.test(piece) ? [piece] : piece.split(/(?<!\bahead)\s(?=(?:and|but|so)\s)/));
const says = (part: string, form: RegExp) => { const text = plain(part), claim = form.exec(text); return claim !== null && !NOT.test(text.slice(0, claim.index)) && !STARTS_IF.test(text) && !IF_THEN.test(text.slice(claim.index + claim[0].length)); };
/** "Open Settings and tap Add to calendar, and your meals are in it" says what happens when they do that. "Check your calendar: the run is in it" does not. */
const A_STEP = /^\W*(?:(?:then|and|now|just|first|also|please|or|so|yes|sure|ok(?:ay)?)\W+)*(?:(?:tap|press|click|subscribe|open (?:Settings|the card)|export|connect|turn (?:it |that )?on)\b|(?:add|save|put|copy|paste|write|block|mark|note|link|sync|import|share|plan|enter|schedule|choose|use)\b.*\b(?:calendar|link|feed)\b)/i;
/** "It is planned and in your calendar", "Monday legs, Friday back, all in your calendar": the second half has no verb of its own. */
const AND_IN = any(`^\\W*(?:(?:and|now|already|also)\\s)+(?:${DID}\\s)?${YOURS}`), ALL_IN = any(`^\\W*(?:and\\s)?(?:all|both|everything)\\s(?:of (?:it|them)\\s|now\\s)?${YOURS}`), IS_NOW = /\b(?:is|are|has been|have been|was|were)\b|['’](?:s|re)\b/i;
/** "Your calendar shows a block from 9 to 10:30" is about their day, and the check on busy times (free-claim.ts) looks at it. "The event is in your calendar" and "a block for your run is in it" are about ours. */
const A_THING = "(?<!\\b(?:after|before|around|with|until|than|over|near|by|to|of|from|next)\\s)\\b(?:the|your|for)\\s(?:(?!calendar|after|before|around|with|until|near|by)\\w+\\s){0,2}?(?:run|ride|workout|training|session|gym|swim|walk|yoga|legs?|dinner|lunch|breakfast|meal|snack)s?\\b";
const OUR_THING = any(A_THING), OURS = any("\\b(?:the|your)\\s(?:\\w+\\s){0,2}?(?:events?|blocks?)\\s(?:is|are)\\b", A_THING);
/** "Your calendar shows a block from 9 to 10:30 and your run at 7": the second half has no verb of its own. */
const A_VERB = /\b(?:is|are|was|were|has|have|can|will|should|starts?|ends?|fits?|goes|needs?)\b|['’]s\b/i, AND_YOURS = /^\W*(?:and\s)?(?:the|your)\s/i, IT_SHOWS = /\bcalendar(?:\s(?:now\s)?(?:has|shows|holds|lists|says)\b|:\s*$)/i;
/** "A block for your run is in your calendar", "one event in your calendar is your run", "your calendar has a block for your run". */
const AN_ENTRY = any(`\\b(?:events?|blocks?)\\b[^,;]*\\b(?:is|are)\\s(?:now\\s|already\\s|also\\s)*${IN_IT}`, `\\b(?:events?|blocks?)\\s${IN_IT}\\s(?:is|are)\\s(?:for\\s)?(?:your|the)\\s`, "\\bcalendar\\s(?:now\\s)?(?:has|shows|holds|lists|says)\\s(?!(?:\\w+\\s){0,3}?(?:hours?|minutes?|min|time|room|space)\\b)");
const partsBefore = (part: string, all: string) => split(all.slice(0, Math.max(0, all.indexOf(part))));
const afterStep = (part: string, all: string) => partsBefore(part, all).some((one) => A_STEP.test(one));
const listed = (text: string, part: string, all: string) => AND_YOURS.test(text) && OUR_THING.test(text) && !A_VERB.test(text) && IT_SHOWS.test(partsBefore(part, all).at(-1) ?? "");
const isThere = (part: string, all: string) => {
  const text = plain(part), at = IT_HAS.exec(text);
  if (saysTheirDay(text) && !OURS.test(text)) return false;
  // "In your calendar, 9 to 10:30 is busy" names a place, and no more.
  if (part !== all && !words(text.replace(HERE, ""))) return false;
  if (afterStep(part, all) || (AND_IN.test(text) && !IS_NOW.test(partsBefore(part, all).at(-1) ?? ""))) return false;
  if (THERE.test(text) && any(OWN).test(all) && !STARTS_IF.test(all)) return true;
  if (listed(text, part, all)) return true;
  return at !== null && !/\?\W*$/.test(all) && !DENIES.test(text) && !STARTS_IF.test(text) && !/\b(?:once|if|when|until|unless|because|what|whether|around)\b/i.test(text.slice(0, at.index)) && !TO_THEM.test(text) && !A_STEP.test(text) && !OTHERS.test(text) && !/\byou (?:said|told me|asked|wanted)\b/i.test(all) && !THE_APP.test(all);
};
/** "I looked for a free hour and put your run in your calendar": the second half has no "I" of its own. */
const AND_WROTE = any(`^\\W*(?:and|then|also)?\\s?(?:then\\s|also\\s)?${DID}${REST}${IN_IT}`), I_BEFORE = /\b(?:I|we)(?:['’]ve|\shave)?\s(?:just\s|also\s)?(?:\w+ed|found|saw|went|made|took|got)\b/i;
const wrote = (part: string, all: string) => says(part, I_WROTE) || (AND_WROTE.test(part) && all.indexOf(part) > 0 && I_BEFORE.test(all.slice(0, all.indexOf(part))));

/** "Put my run in my calendar", "make a calendar event for dinner", "I want my workouts in my calendar". "Schedule my workouts around the meetings in my calendar" asks for a plan. */
const PUTS = "\\b(?:put|add|sav(?:e|ing)|schedul(?:e|ing)|book|block|set|enter|place|send|sync|export|get|mov(?:e|ing)|drop|stick|throw|pop|adding|putting|write|note|pencil|make|create)\\b";
const UP_TO = "(?:(?!\\b(?:around|between|because|based on|what is|(?:the|my) (?:meetings?|appointments?|calls?|gaps?|free \\w+))\\b)[^.?!])*";
const ASK = any(`${PUTS}${UP_TO}${IN_IT}`, `\\b(?:want|need|like|love)\\s(?:to\\s(?:have|get|put|add)\\s)?(?!nothing|too|more|less)(?:my|it|this|that|them|all|these|those|an?|the|some|[\\w'’-]+(?=\\s(?:in|on|into|to)\\s))(?:\\s(?!but\\b|with\\b|nothing\\b|days?\\b)[\\w'’-]+){0,4}?\\s${IN_IT}`, "^\\W*calendar\\b(?!\\s(?:is|was|has|says)\\b)", "\\b(?:put|add)\\s(?:it|this|that|them)\\s(?:to|in|on)\\smy\\scal\\b", `\\b(?:create|make|add|send|set|need|want|get|book)\\b[^.?!]*${AN_EVENT}`, "\\b(?:sync|share|connect|link)\\b[^.?!]*\\bwith\\smy\\s(?:\\w+\\s)?calendar\\b", "\\b(?:update|fill)\\s(?:my|the)\\s(?:[\\w'’-]+\\s)?calendar\\b|\\bsync\\b[^.?!]*\\bcalendar\\b");
/** "Remind me what to eat tonight" and "let me know when to eat" are questions. */
const REMIND_ME = any("\\b(?:remind|wake|ping|nudge|buzz|alert|notify|text|message|call|email|write)\\sme\\s(?:(?!(?:what|how|which|where|why|who|when|if|that|of|again)\\b)[\\w'’-]+\\s){0,3}?(?:to|(?:up\\s)?at\\s\\d|in\\s(?:\\d|an?\\b)|every|before)\\b", "\\bset\\s(?:an?|my|the)\\s(?:\\w+\\s)?alarm\\b", "\\b(?:set|make|create|add|put|need|want|give me|send me)\\b[^.?!]*\\b(?:reminders?|nudge|ping)\\b", "\\b(?:tell me|send me a (?:message|text|notification))\\s(?:\\w+\\s)?at\\s\\d", "\\bdon['’]?t let me forget\\b", "\\blet me know when\\s(?:it['’]?s|it is)\\stime\\b");
/** "Schedule my run for tomorrow at 7" can be about their plan in the app: then only a false "Done!" counts. */
const PLANS = /\b(?:schedule|pencil|(?:block|book)(?:\sout|\sme)?\s(?=\d|an?\s|half|time|some|my))\b(?![^.?!]*\b(?:meals?|foods?|rest day)\b)[^.?!]*\b(?:\d|an? hour|half an hour|tomorrow|tonight|today|\w+day|morning|noon|afternoon|evening)/i;
/** "Plan my swim for Thursday at 7" and "put a run on my schedule" ask for a time too. "Plan my day" and "plan my meals for Monday" do not. */
const PLAN_AT = /\b(?:plan|arrange|set up|organi[sz]e)\s(?:me\s)?(?:an?|my|the)\s(?!(?:\w+\s)?(?:day|week|month|meals?|food|menu|breakfast|lunch|dinner|snacks?)\b)[^.?!]*\b(?:\d|tomorrow|tonight|today|\w+day|morning|noon|afternoon|evening)\b|\b(?:put|add|get|note|write)\b[^.?!]*\b(?:in|on|to|into) my (?:schedule|agenda|diary)\b/i;
/** "How do I add my meals to my calendar?" and "should I?" ask for an answer, not for an event. */
const ASKS_HOW = /^\W*(?:(?:and|so|ok|okay|hey|also|but)\W+)*(?:how(?! about)|should|where|why|what|when|which|who|is it|do I|do you|does)\b/i;
const TOLD = /(?<!\b(?:can|could|may|might|should|do|did|shall|if|when|how)\s)\bI(?:['’]ve|\s(?:have|just|already|did|now))*\s(?:put|added|saved|scheduled|booked|blocked|tapped|moved)\b/i;
const REFUSES = /\b(?:do not|don['’]?t|never|no need to|stop|without)\b(?!\sforget\b)[^.?!,;]*\b(?:calendar|reminders?)\b/i;
const OFFER = any("\\b(?:put|add|want|shall|should|like|card|save|schedule)\\b[^.?!]*\\bcalendar\\b[^.?!]*\\?");
/** With a card in the chat: "make it 8", "cancel my run", "8 am please", "add dinner at 7 too". */
const CHANGES = any("\\b(?:make|move|change|shift|push|bump|set(?!\\sup\\b)|switch|put|start)\\s(?:it|that|them|this|(?:(?:my|the)\\s)?(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+)\\s(?:to\\s|at\\s|for\\s|on\\s|an?\\s)?(?:\\d|\\w+day\\b|tomorrow|earlier|later|longer|shorter|noon|half|hour)", `\\b(?:cancel|delete|remove|undo|reschedule)\\b|\\b(?:move|change|shift)\\b${UP_TO}${IN_IT}|\\btake\\b[^.?!]*${OUT_OF_IT}`,
  "^\\W*(?:(?:no|actually|sorry|wait|and|or)\\W+)*(?:at\\s)?\\d{1,2}(?:[:.]\\d\\d)?\\s?(?:am|pm)?\\W*(?:please|instead|then|is better|works better)?\\W*$", "\\badd\\b[^.?!]*\\b(?:too|also|as well)\\b",
  "\\blet['’]?s\\s(?:do|make it|say|go (?:for|with|at))\\s(?:it\\s)?(?:at\\s|on\\s)?(?:\\d|\\w+day\\b|tomorrow|noon)", "\\b(?:can|could)\\swe\\s(?:do|make it|say)\\s(?:it\\s)?(?:at\\s|on\\s)?(?:\\d|\\w+day\\b|tomorrow|noon)|\\b(?:how|what) about\\s(?:at\\s|on\\s)?(?:\\d|\\w+day\\b|tomorrow|noon)|^\\W*(?:a (?:bit|little) |an hour )?(?:later|earlier)\\b|\\brename\\b|\\bget rid of\\b|^\\W*(?:no\\W+)?scratch (?:that|it)\\b|\\btake (?:it|that|them) off\\b", "\\b(?:clear|empty|wipe)\\s(?:out\\s)?my\\s(?:\\w+\\s)?calendar\\b", "\\b(?:skip|drop|scrap)\\s(?:it|that|this|them|(?:my|the)\\s\\w+)\\b", "\\b(?:don['’]?t|do not)\\s(?:want|need)\\b[^.?!]*\\b(?:it|that|them|event|any ?more)\\b", "\\b(?:can['’]?t|cannot)\\s(?:(?:do|make|run|train|go|be there)\\s)?(?:(?:it|that)\\s)?(?:on\\s|at\\s)?(?:\\d|\\w+day\\b|tomorrow|tonight|then)");
/** "Add a banana to lunch too" and "remove the cheese" are about the plan of the app, unless the card has an event with that word. */
const APP_THINGS = /\b(?:breakfast|lunch|dinner|supper|snacks?|meals?|plate|foods?|k?cal(?:ories)?|protein|carbs|fat|\d+\s?(?:g(?:rams)?|mg|ml)|list|targets?|goals?|weight|sets|reps|kg)\b/gi;
const NO_THING = new Set("a about actually add again all also am an and any anymore appointment around as at back be better bit by calendar can can't cancel cannot card cant change could delete do does don't dont drop earlier entry event events everything for from get go half hour hours how i i'd i'm in instead is it it's its just later let let's lets little longer make me min minutes more move much my need no noon not now of off on one ones or out please push put reminder reminders remove rename reschedule rid say schedule scrap scratch session set shift shorter should skip sorry start stop switch take thanks that that's the their them then there these they thing this those time times to today together tomorrow tonight too training undo until up wait want was we well were what what's when will with work workout workouts works would yes you your".split(" "));
/** "Is it in my calendar?", "did you add it?" after a card. */
const IS_IT_IN = any(`(?<!\\b(?:what|which|when|where|how|why|who)(?:\\s\\w+)?\\s)(?<!\\b(?:I|we)\\s)\\b(?:is|are|was|were|has|have|did|does)\\s(?:it|that|this|they|these|everything|you|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+)${NOW}(?:\\s(?:been|get|go|put|add|save|schedule|book|block|${DID})){0,2}(?:\\s(?:it|that|this|them|everything|(?:my|the)\\s(?:[\\w'’-]+\\s){0,3}?[\\w-]+))?\\s(?:in|into|on|onto|to)\\s${OWN}(?!\\s(?:mean|show|say|tell|count|stand|work|an?|the)\\w*\\b)`);
const DID_IT = /^\W*(?:(?:so|and|ok|okay|wait|oh|great|perfect|nice|cool|thanks)\W+)*(?:(?:did|have) you (?:just |already )?(?:add|put|sav|schedul|book|do|did|done|get|got|ma[kd]e|set|send|sent|creat|sync)\w*\b|(?:is|are|was|were) (?:it|they|that|this|everything|all of it) (?:now |all |already )?(?:(?:in|on)(?=\W*$|\s(?:there|now|yet|already)\b)|there|added|done|saved|set|scheduled|booked)\b|(?:it|that)(?:['’]s| is) (?:now |all |already )?(?:in (?:there|my calendar)|on my calendar|done|added|saved|set)\b[^.!?]*\?|do I (?:still |also )?(?:have|need) to (?:tap|add|save|do)\b|(?:did|has) it (?:(?:work|add|save|sync)\w*\b|(?:go|gone|been|get|got) (?:in|into|to|on|through|added|saved|there)\b)|(?:added|done|in there|saved|booked|scheduled)\W*\?)/i;
const GO = /^\W*(?:yes|yep|yeah|sure|ok(?:ay)?|please|go|do (?:it|that)|perfect|great|sounds good|looks good)\b/i;
/** The answer asks for the event, the day or the time that is missing, not "anything else today?" or "what do you want to eat?". */
const ASKS_BACK = any("\\b(?:(?:what|which)\\s(?:\\w+\\s)?(?:day|days|date|time|times|hour|one|event|workout|run|meal|calendar)|when|how\\s(?:long|many\\sminutes))\\b[^.!?]*\\?", "\\b(?:right|correct|ok(?:ay)?|good|works?|better|instead)\\?", "\\b(?:shall|should|do|does|is|would|and|at|for|or|tomorrow|today)\\b[^.!?]*(?:\\b\\d|\\b(?:tomorrow|\\w+day|morning|evening|start|minutes|long)\\b)[^.!?]*\\?",
  "^\\W*(?:(?:yes|sure|ok(?:ay)?|just|then|first|please|and|so)\\W+)*(?:tell me|give me|pick|choose|I need|say)\\b[^.!?]*\\b(?:day|days|date|dates|time|times|when|long|later|which|what)\\b");
const NO_EVENT = /\b(?:else|eat|eating|sleep|feel|food|snack|drink|weigh)\b/i;
const asksBack = (text: string) => (/^[^.!?]*\?\s*$/.test(text) && !NO_EVENT.test(text)) || sentences(text).some((said) => ASKS_BACK.test(said) && !NO_EVENT.test(said) && !/^\W*(?:locked|done|all set|see you)\b/i.test(said));

/** What they say now, what the coach said before that, the events on a card further up, and if this turn did something else for them. `reminds`: the app sends
 * reminders itself, so "remind me at 8" is not about the calendar. `vouched`: reminder-gate.ts has read this answer, so "I'll remind you at 8" is true. */
export type CalendarTalk = { said: string; before?: string | null; card?: string | null; acted?: boolean; reminds?: boolean; vouched?: boolean };
const afterOurs = ({ before }: CalendarTalk) => OUR_LINES.some((line) => before?.includes(line));
/** One of their sentences asks for it, and the part about the calendar does not say that they did it themselves, or do not want it. */
const wants = (text: string, form: RegExp) => sentences(text).some((said) => form.test(said) && !ASKS_HOW.test(said) && !said.split(/[,;]\s/).some((part) => /calendar|remind/i.test(part) && (TOLD.test(part) || REFUSES.test(part))));
const wantsEvent = (talk: CalendarTalk): boolean => wants(talk.said, ASK) || (GO.test(talk.said) && words(talk.said) <= 6 && (OFFER.test(talk.before ?? "") || [NOT_IN_CALENDAR, NO_REMINDER].some((line) => talk.before?.includes(line))));
/** The words that name a thing, without the small words, the times and the words for an event. */
const named = (text: string) => (text.toLowerCase().replaceAll("’", "'").match(/[\p{L}\d:.'-]+/gu) ?? []).map((word) => word.replace(/^[.'-]+|[.:'-]+$/g, "")).filter((word) => word && !NO_THING.has(word) && !IS_TIME.test(word));
/** "Remove the cheese" and "make it vegan" name something that is not on the card. */
function ofCard(said: string, card: string): boolean {
  const on = new Set(card.toLowerCase().match(/[\p{L}'’]+/gu)), things = named(said);
  return /\badd\b[^.?!]*\bat \d/i.test(said) || ((said.match(APP_THINGS) ?? []).every((word) => on.has(word.toLowerCase())) && (!things.length || things.some((word) => on.has(word))));
}
const IN_THEIRS = any(OUT_OF_IT, `\\b(?:cancel|delete|remove|reschedule|rename|move|change|shift)\\b[^.?!]*${IN_IT}`, "\\b(?:clear|empty|wipe)\\s(?:out\\s)?my\\s(?:\\w+\\s)?calendar\\b");
const wantsChange = ({ said, card, acted }: CalendarTalk) => !acted && sentences(said).some((one) => ((card && ofCard(one, card)) || IN_THEIRS.test(one)) && wants(one, CHANGES));
export const asksForEvent = (talk: CalendarTalk): boolean => wantsEvent(talk) || (!talk.reminds && wants(talk.said, REMIND_ME));
const asksIfIn = (talk: CalendarTalk) => IS_IT_IN.test(talk.said) || (afterOurs(talk) && DID_IT.test(talk.said));
/** The app has reminders for meals of its own: "turn them on in Settings, under Schedule". */
const APP_REMINDS = /\b(?:Settings|Schedule)\b/;
const parts = (text: string) => sentences(text).flatMap((said) => split(said).map((part) => ({ part, said })));
const asksAny = (talk: CalendarTalk) => asksForEvent(talk) || asksIfIn(talk) || wantsChange(talk);
const mayPlan = (talk: CalendarTalk) => !talk.acted && wants(talk.said, PLANS);
/** Nobody asked for an event: "your run is in it" is a claim, and "so it is there in the morning" only worth one more try. */
const IN_IT_NOW = any(`^\\W*(?:(?:and|so)\\s)?(?:it|they|(?:your|the|my)\\s(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+)(?:['’](?:s|re)|\\s(?:is|are))\\s(?:all\\s|already\\s|now\\s)*in\\s(?:it|there)\\b`, `^\\W*${ME}${DID}\\s[^,;]*\\bthere\\b`);
/** "Tap Google on the card" to somebody who asked for an event and got no card. */
const A_CARD = /\b(?:on|tap|see|check|open|use) the (?:calendar )?card\b|\bthe card (?:has|shows|is|adds|puts)\b|\btap (?:google|apple)\b|\b(?:here is|here['’]s|I(?:['’]ve| have)? made|I(?:['’]ve| have)? created) (?:an?|the|your) (?:calendar )?card\b/i;
/** "Your protein is set at 160 g" is about the app. */
const IN_APP = /\b(?:in|on|to|from) (?:your |the )?(?:plan|Today|app|Settings|list)\b/;
/** "Legs are scheduled for 18:00" to somebody who asked for their run is about something else. */
const aboutOther = (part: string, asked: string) => {
  const things = named(/^\W*((?:[\w'’-]+\s){1,4}?)(?:is|are|was|were|has been|have been)\s/i.exec(part)?.[1] ?? ""), theirs = new Set(named(asked));
  return things.length > 0 && !things.some((word) => theirs.has(word));
};
/** "I went ahead and added it" */
const AND_DID = /^\W*and\s(?:just\s)?(?:added|saved|scheduled|booked|put)\s(?:it|them|that|this|your)\b/i;
/** "My run is in my calendar at 7, what do I eat before?": they say that it is in there, so "your run is in your calendar at 7" is no claim of ours. */
const THEY_SAY = any(`\\bmy\\s(?:google\\s)?calendar\\s(?:has|shows|says)\\b`, IN_IT);
const theySay = (talk: CalendarTalk) => !asksAny(talk) && (TOLD.test(talk.said) || (talk.said.match(/[^.!?,;]+[.!?,;]?/g) ?? []).some((part) => THEY_SAY.test(part) && !part.endsWith("?") && !ASKS_HOW.test(part) && !/^\W*(?:is|are|did|does|has|have you|can|could|will|would|shall)\b/i.test(part)));
/** "How do I add a card to my calendar?" and "where do I find the event?" get an explanation: "then the event is in your calendar" claims nothing. */
const HOW_IT_WORKS = /^\W*(?:(?:and|so|ok|okay|but)\W+)*(?:how|where|should|why|do you|what (?:do|does|is|are) (?:the|these|those|an?)\b)/i, ITS_WORDS = /\b(?:calendar|card|event|feed|link|tap)\b/i;
const explains = ({ said }: CalendarTalk) => sentences(said).some((one) => HOW_IT_WORKS.test(one) && ITS_WORDS.test(one));
/** "I'll remind you to drink at 9" is false in every talk. "I'll call you Sam" and "I'll nudge you a bit" only answer a wish for a reminder. */
const REMINDS_AT = any("\\bI(?:['’]ll|\\swill|\\sam going to|['’]m going to)\\s(?:\\w+\\s)?remind\\syou\\s(?:to|at|on|in|before|every|tomorrow|tonight|again|then)\\b", "\\bI(?:['’]ll|\\swill|['’]m going to)\\ssend\\syou\\san?\\s(?:\\w+\\s)?reminder\\b", "\\bI(?:['’]ll|\\swill|\\sam going to|['’]m going to)\\s(?:\\w+\\s)?(?:ping|nudge|notify|alert|wake|buzz|message|text|check in with)\\syou\\b[^.?!,;]*\\b(?:at\\s\\d+|in\\s\\d+\\s?(?:min|hour)|every\\s(?:\\d+|hour|morning|day|evening|night|few|couple|two|three|half)\\b|this\\s(?:morning|evening)|tomorrow|tonight|then)\\b", "\\bI(?:['’]ve|\\shave)?\\s(?:just\\s)?set\\s(?:you\\s)?(?:up\\s)?(?:(?:an?|the|your)\\s)?(?:\\w+\\s)?(?:reminder|alarm)s?\\b");
/** "Schedule my run for 7" and a turn that did nothing: "I scheduled it" and "I put your run at 7" are false. "I put squats first" and "I made it 60 km" are the plan that they asked for: with a word that is not theirs the sentence stays. "I scheduled your run" to "block an hour for training" may have one. */
const I_PUT = any(`${ME}(?:put|added|saved|scheduled|booked|blocked|created|set|entered|placed|noted|marked|penciled|pencilled)\\b`), PUT_WORDS = new Set("ahead already and gone have just now put added saved scheduled booked blocked created set entered placed noted marked penciled pencilled successfully we've i've went".split(" "));
const I_BOOKED = any(`${ME}(?:scheduled|booked|blocked|penciled|pencilled)\\s(?:in\\s)?(?:it|that|this|your)\\b`);
/** "I put 45 minutes: squats, rows and presses" is the plan, when the 45 is not theirs. */
const LENGTH = /\b(?:put|set)\s(?:in\s)?(\d+)[\s-]?min(?:ute)?s?\W*$/i, ownLength = (part: string, asked: string) => { const minutes = LENGTH.exec(part)?.[1]; return Boolean(minutes) && !new RegExp(`\\b${minutes}\\b`).test(asked); };
const putTheirs = (part: string, asked: string, theirs = new Set(named(asked))) => says(part, I_PUT) && !ownLength(part, asked) && named(part).filter((word) => !theirs.has(word) && !PUT_WORDS.has(word)).length <= (says(part, I_BOOKED) ? 1 : 0);
const IS_BOOKED = any("^\\W*(?:(?:done|ok(?:ay)?|yes|sure|great)\\W+)*(?:your|the)\\s(?:[\\w'’-]+\\s){0,2}?[\\w'’-]+\\s(?:is|are)\\s(?:now\\s|all\\s)*(?:scheduled|booked|blocked)\\b");
/** What is false in an answer without a card. Their question decides how far a "done" goes, and is never enough by itself. */
function untrue(part: string, said: string, talk: CalendarTalk, asked = asksAny(talk), hasCard = false): boolean {
  if (wrote(part, said) || (!talk.vouched && !APP_REMINDS.test(said) && (says(part, REMINDS_AT) || (asksForEvent(talk) && says(part, I_REMIND))))) return true;
  if (asksIfIn(talk) && THERE.test(plain(part)) && !DENIES.test(plain(part))) return true;
  if (isThere(part, said) && !theySay(talk) && (asksAny(talk) || (!explains(talk) && ([IS_THERE, IN_IT_NOW, AND_IN, ALL_IN].some((form) => says(part, form)) || (OUR_THING.test(part) && (AN_ENTRY.test(part) || listed(plain(part), part, said))) || (THERE.test(plain(part)) && /^\W*(?:check|look (?:in|at))\b/i.test(said)))))) return true;
  // "I added milk" is true when the turn did that. "Done!" alone says too much.
  if (talk.acted && (words(part) > 3 || /\bI\b/.test(part))) return false;
  if (IN_APP.test(part) || afterStep(part, said) || (part.match(APP_THINGS) ?? []).some((word) => !talk.said.toLowerCase().includes(word.toLowerCase()))) return false;
  if (!talk.card && !hasCard && asksForEvent(talk) && says(part, A_CARD)) return true;
  if (aboutOther(part, `${talk.said} ${talk.card ?? ""}`)) return false;
  if ((mayPlan(talk) || PLAN_AT.test(talk.said)) && (says(part, IS_BOOKED) || putTheirs(part, `${talk.said} ${talk.card ?? ""}`))) return true;
  return (asked && (says(part, DONE) || (AND_DID.test(part) && I_BEFORE.test(said.slice(0, said.indexOf(part)))))) || (wantsChange(talk) && says(part, CHANGED));
}
/** An answer that is only a yes, or only a time, to somebody who asked for an event, a change or a reminder, or if it is in there. */
const onlyYes = (text: string, talk: CalendarTalk): boolean => (sentences(text).every(bare) && (YES.test(text) || A_TIME.test(text)) && (asksAny(talk) || (mayPlan(talk) && YES.test(text)))) || (asksIfIn(talk) && sentences(text).some(agrees));
/** No card came with this reply. The line that is true when it says something else. */
export function calendarLine(text: string, talk: CalendarTalk): string | null {
  const wrong = parts(text).filter(({ part, said }) => untrue(part, said, talk)).map(({ part }) => part), yes = onlyYes(text, talk);
  if (!wrong.length && !yes) return null;
  if (wantsChange(talk) && (yes || wrong.some((part) => [DONE, CHANGED, I_WROTE].some((form) => says(part, form))))) return CANNOT_CHANGE;
  if (!talk.reminds && (wrong.some((part) => says(part, I_REMIND)) || (wants(talk.said, REMIND_ME) && !wantsEvent(talk)))) return NO_REMINDER;
  return talk.card ? ON_CALENDAR_CARD : NOT_IN_CALENDAR;
}
/** The answer says nothing at all about the event that they asked for. */
export const leftOut = (talk: CalendarTalk): string | null => (wantsChange(talk) ? CANNOT_CHANGE : wantsEvent(talk) ? NOT_IN_CALENDAR : null);
/** With their calendar in the talk and nothing done, each word that can say "I did it" is worth one more try of the model, however the sentence is built, unless the answer says that it did not. */
const CAN_CLAIM = /\b(?:done|added|saved|set|scheduled|booked|blocked|created|made|moved|changed|updated|remov\w+|deleted|cancell?ed|cleared|took|taken|gone|no longer|planned|sorted|arranged|handled|confirmed|reserved|slot|worked|no more|put (?:it|that|this|them|your|\d+)|locked|held|went ahead|in there|is in(?=\s(?:too|now|as well)\b|\W*$)|(?:in|on) your (?:schedule|agenda|diary)|remind\w*|I(?:['’]ll| will))\b/i;
const HONEST = /\b(?:cannot|(?:could|have|did) not|unable|not (?:yet|in|able)|nothing (?:is|was)|tap|card)\b|\b(?:ca|could|have|did)n['’]?t\b/i;
const inTheTalk = (talk: CalendarTalk) => asksAny(talk) || mayPlan(talk) || Boolean(talk.card) || afterOurs(talk) || PLAN_AT.test(talk.said);
/** They asked for an event and get neither a card nor a question back, or the words can say that it is in there and as well something true: one more try of the model, and its next answer stays. */
export const doubtsCalendar = (text: string, talk: CalendarTalk): boolean => calendarLine(text, talk) !== null || (!talk.acted && !asksBack(text) && !APP_REMINDS.test(text) && ((asksAny(talk) && !DENIES.test(plain(text))) || (inTheTalk(talk) && !HONEST.test(text) && (CAN_CLAIM.test(text) || sentences(text).some(agrees))))) || parts(text).some(({ part, said }) => (isThere(part, said) && !theySay(talk)) || (!talk.vouched && says(part, I_REMIND) && /remind|alarm|notif/i.test(part)));

/** A sentence that can matter for their health always stays. */
const CARE = new RegExp(`\\b(?:${["doctors?|GP|physician|pharmacist|clinician|dietitian|midwife|nurse|therapist|physio\\w*|care team|hospital|clinic|emergency|ambulance|911|112|999|medic\\w*|surgery|label|vaccine", "allerg\\w*|intoleran\\w*|(?:pea)?nuts?|gluten|wheat|milk|dairy|lactose|eggs?|soya?|shellfish|fish|sesame|rules?",
  "pain\\w*|hurts?|symptoms?|dizz\\w*|faint\\w*|light-?\\s?headed|shak(?:y|ing)|weak|sore|aches?|aching|sick|ill|fever|rash|infect\\w*|swell\\w*|swollen|bleed\\w*|blood|sugar|glucose|insulin|carbs|sensor|inhaler|asthma|epipen|pressure|heart|chest|breath\\w*|kidneys?|liver|pregnan\\w*|breastfeed\\w*|postpartum|injur\\w*|knees?|ankles?|hips?|shoulders?|hamstrings?|calf|calves|achilles|rest|sleep|water|juice|drink|fast(?:ing)?",
  "dos(?:e|es|age|ing)|overdos\\w*|mg|pills?|tablets?|too (?:much|many|high|hard|soon)|at most|at least|danger\\w*|harm\\w*|risk\\w*|poison\\w*|toxic|unsafe|safe(?:ly|ty)?|careful\\w*|caution|warn\\w*|clash\\w*|interact\\w*|not|never|avoid|stop|no"].join("|")})\\b|n['’]t\\b`, "i");
/** "Call 911 now." stands before all that is about a card. "Call 911 if it gets worse" can wait. */
const URGENT = /^(?!.*\b(?:if|when|unless|in case)\b).*\b(?:911|112|999|988|ambulance|emergency)\b/i;
const ABOUT = /\bcalendar\b|\b(?:put|add|schedule|book|block|save|make)\s(?:it|that|this|them|one|an? event)\b/i;
const FILLER = /^\W*(?:(?:please|pls|thanks?(?: you)?|thx|now|ok(?:ay)?|yes|yeah|sure|and|also|too|then|for me|me|can you|could you|at|on|for|from|to|till|until|this|next|every|the|\d[\d:.]*|am|pm|min(?:ute)?s?|hours?|h|\w+day|tomorrow|tonight|morning|afternoon|evening|noon|week)\b\W*)*$/i;
const ABOUT_CARD = /\b(?:on|in|see|check|the|this|a) (?:the |this |your )?(?:calendar )?(?:cards?|buttons?)\b(?! game)|\btap (?:it|on|add|save|the (?:card|button|google|apple)|below|above|to (?:add|save|put))\b/i;
/** "Only the runs are on the card, so ask me for the lifts" does not just repeat it. */
const SAYS_MORE = /\b(?:only|just|ask|rest|others?|fits?|holds?|left|next|but|if|first|then|before|after|wrong|once|\d+ of|too|also|with|settings|schedule|link|feed)\b/i, LOOK = /^\W*(?:(?:and|so|please|just)\s)*(?:check|look|open|see)\b.*\bcalendar\b/i;
const upper = (text: string) => {
  const said = text.replace(/\s+/g, " ").trim().replace(/^(?:and|but|so)\s/i, "").replace(/[\s,;:–—.]+$/, "");
  return said && `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[!?]$/.test(said) ? "" : "."}`;
};
const TOOK_OUT = any(`${ME}(?:took|taken|removed|deleted|cancell?ed|cleared|dropped)\\b`);
const I_DID_IT = any(`^.*?${ME}${DID}`, "^.*?\\b(?:I['’]ll|I will|let me)\\s(?:\\w+\\s)?(?:put|add|save|schedule|book|block|make|create|set)\\b", "^\\W*(?:(?:done|ok(?:ay)?|yes|sure|and|so|but|it['’]s|it is|you['’]re|you are)\\W+)*(?:all\\s|now\\s)?(?:added|saved|scheduled|booked|blocked|noted|set)\\b");
/** "I put a walk in your calendar because of your fever" has a reason that they need: "My plan is a walk because of your fever." Of "I took your run out of it because of your fever" only the reason is left. */
function asPlan(part: string): string {
  const why = TOOK_OUT.test(part) ? /\b(?:because|since|for)\b.*$/i.exec(part)?.[0] : undefined;
  if (why) return upper(`This is ${why}`);
  const said = part.replace(HERE, ""), plan = said.replace(I_DID_IT, "").trim().replace(/^(?:it|that|them|these|those)\b/i, "this");
  return I_DID_IT.test(said) ? upper(`My plan is ${/^(?:for|at|on|because|with|to|so|if|once|only)\b/i.test(plan) ? "this " : ""}${plan}`) : upper(said);
}
/** `line` is what is true, and it comes first. Of the answer only what is false goes, and beside a card also what repeats it. */
export function besideCalendar(text: string, talk: CalendarTalk, line: string): string {
  const card = line === CALENDAR_READY, change = wantsChange(talk), asked = card || asksAny(talk) || mayPlan(talk), when = /(?:^|[.!?,;]\s*|\band\s)(?:(?:please |also )?tell me )?(?:when|what time|which day|how (?:long|many|much|far|early|late|often))\b|\bor\b[^.!]*\?/i.test(talk.said);
  const more = talk.said.split(/[.!?,;\n]+|\band\b/).some((part) => /^\W*(?:so |also )?(?:can|could|may|is|are|am|do|does|did|should|will|would|has|have|was)\b/i.test(part) && ![ABOUT, IS_IT_IN, DID_IT, FILLER, REMIND_ME, PLANS, ...(change ? [CHANGES] : [])].some((form) => form.test(part)));
  const kept = sentences(text).filter((said) => !OUR_LINES.includes(said)).flatMap((said) => {
    // "Yes!" answers their other question too, and a time answers a "when".
    if (asked && bare(said) && (YES.test(said) || A_TIME.test(said))) return (more && /^\W*(?:yes|yep|yeah|yup|sure|of course|absolutely|certainly|correct|exactly)\b/i.test(said) && !DONE.test(said)) || (when && !YES.test(said)) ? [said] : [];
    const all = split(said), wrong = all.filter((part) => untrue(part, said, talk, card || asksAny(talk), card));
    if (wrong.length) {
      // "Tap the card, and it is in your calendar": with no card the second half is as false.
      const noCard = !card && wrong.some((part) => A_CARD.test(part)), right = all.filter((part) => !wrong.includes(part) && !(noCard && (THERE.test(part) || HERE.test(part)))), left = right.join(" ");
      const stays = CARE.test(left) || (words(left) > 2 && !bare(left) && !LOOK.test(left)), reasons = wrong.filter((part) => CARE.test(plain(part))).map(asPlan);
      // "Your run is in your calendar at 7" still says when it is, which counts when they asked something else.
      const facts = reasons.length || (asked && !when && !stays) ? [] : wrong.filter((part) => HERE.test(part) && !/\b(?:see|find)\b/i.test(part) && !says(part, I_WROTE) && !says(part, I_REMIND) && A_TIME.test(part));
      const rest = all.filter((part) => facts.includes(part) || (stays && right.includes(part))).map((part) => facts.includes(part) ? part.replace(HERE, talk.card || card ? "on the card" : "").replace(/\s(?:is|are)\s*(?=\W*$)/i, "") : part).join(" ");
      return [...reasons, ...(rest ? [upper(rest)] : [])];
    }
    return card && ABOUT_CARD.test(said) && !CARE.test(said) && !SAYS_MORE.test(said) ? [] : [said];
  });
  // A reply holds this many sentences. When there are more, the last ones that are not about their health go.
  for (let i = kept.length - 1; kept.length > REPLY_MAX_SENTENCES - 1 && i >= 0; i -= 1) if (!CARE.test(kept[i])) kept.splice(i, 1);
  const rest = kept.slice(0, REPLY_MAX_SENTENCES - 1);
  return (rest.some((said) => URGENT.test(said)) ? [...rest, line] : [line, ...rest]).join(" ");
}
