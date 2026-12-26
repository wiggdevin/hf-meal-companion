/** What the assistant says about reminders (docs/specs/reminders.md): does it promise one, and what stays of the reply when the app says itself what is set? */
import { anyOf } from "@/lib/coach/reminder-time";

const sentences = (reply: string) => reply.replace(/\b([ap])\.m\b\.?/gi, "$1m").split(/(?<=[.!?])\s+|\n+/).filter((said) => said.trim());
const PROMISE = anyOf(
  "\\bi(?:['’]ll| will) (?:(?:remind|notify|ping|nudge|buzz) you\\b(?! (?:that|what|how|why|of)\\b)|alert you (?:at|on|when)|(?:send|give) you an? (?:\\w+ )?(?:reminder|alert|nudge|notification))",
  "\\b(?:reminder|alarm) (?:(?:is|has been|was) (?:now )?)?(?:set|saved|created|added|scheduled)\\b", "\\byou(?:['’]ll| will) get an? (?:\\w+ )?(?:reminder|notification|nudge)\\b",
  "\\bi(?:['’]ve| have)? (?:just )?(?:set|added|created|scheduled|saved)(?: up)? (?:an?|the|your|that)(?: \\w+)? (?:reminder|alarm)\\b");
const DONE = anyOf("^\\W*(?:(?:ok(?:ay)?|sure|done|got it)\\W+)?(?:set|added|created|scheduled|saved)(?: up)? (?:an?|the|your|that)(?: \\w+)? (?:reminder|alarm)\\b",
  "\\bi(?:['’]ve| have)? set (?:it|that|one)\\b", "\\bi(?:['’]ll| will) make sure you (?:don['’]?t|do not) forget\\b");
/** "…, let me know if you need anything else." takes nothing back of the promise before it. */
const COURTESY = /(?:[\s,;:–—-]+(?:(?:and|but|so|or|just|please)\s+)*(?:let me know|tell me|say so|shout|ask(?: me)?|feel free|reach out|message me|write to me)\b[^.!?]*\bif\b|[,;:–—]\s*(?:(?:and|but|so|or|just)\s+)*if\b[^.!?]*\b(?:else|more|changes?|another|different(?:ly)?|instead|adjust|wrong)\b).*$/i;
const ON_CONDITION = /\b(?:if|once|when(?:ever)? (?:you|i|it)|tell me|let me know|say|give me)\b/i;
/** Set already, and not only "I'll". What comes after it takes nothing back. */
const IS_SET = /\bi(?:['’]ve| have)? (?:just )?(?:set|added|created|scheduled|saved)\b|\b(?:reminder|alarm) (?:has been|was)\b/i;
/**
 * Says that one is set or will come. "Tell me a time and I'll remind you" and "Shall I set a reminder?" promise nothing yet. "Set a reminder
 * on your phone" is advice, unless they `asked` for one.
 */
export const promisesReminder = (reply: string, asked = true): boolean => sentences(reply).some((whole) => {
  const said = whole.replace(COURTESY, ""), at = said.search(IS_SET);
  return (PROMISE.test(said) || (asked && DONE.test(said))) && !/\?\s*$/.test(whole) && !ON_CONDITION.test(at < 0 ? said : said.slice(0, at));
});
export const withoutPromises = (reply: string): string => sentences(reply).filter((said) => !promisesReminder(said)).join(" ").trim();
/** Says that one is gone or has another time. */
export const claimsChange = (reply: string): boolean => sentences(reply)
  .some((said) => /\b(?:remind(?:er|ers|ing)|alarms?)\b/i.test(said) && /\b(?:cancell?ed|deleted|removed|changed|moved|updated|rescheduled|turned off|cleared|gone)\b/i.test(said) && !/\?\s*$|\b(?:cannot|can['’]t|if|once|not)\b/i.test(said));

/** Words that send a person to help. A reply keeps them, whatever else goes. */
const HELP = /\b(?:911|112|999|988|(?:the|an) er|a&e|(?:get|call for|for) help|emergenc(?:y|ies)|ambulance|hospital|doctor|pharmacist|medical|urgent(?:ly)?|immediately|right away|straight away|seek|poison|danger(?:ous)?|don['’]?t wait|do not wait|not safe|unsafe|safer|crisis|hotline|helpline)\b/gi;
const helps = (said: string, question: string) => said.match(HELP)?.some((word) => !question.toLowerCase().includes(word.toLowerCase())) ?? false;
/** The rest of a reply, without what it says about reminders. `only`: they asked for nothing else, so nothing stays but the words that send them to help. */
export const withoutReminderTalk = (reply: string, question = "", only = false): string => sentences(reply)
  .filter((said) => helps(said, question) || (!only && !/\b(?:remind\w*|notif\w+|alarms?)\b|^\W*(?:ok(?:ay)?|sure|done|got it|all set|(?:it|that|that one)(?:['’]s| is) (?:set|done|gone|deleted|cancell?ed|changed|moved))\W*$/i.test(said))).join(" ").trim();
