/** What the assistant says about reminders (docs/specs/reminders.md): does it promise one, and what stays of the reply when the app says itself what is set? */
import { anyOf } from "@/lib/coach/reminder-time";

export const sentences = (reply: string) => reply.replace(/\b([ap])\.m\b\.?/gi, "$1m").split(/(?<=[.!?])\s+|\n+/).filter((said) => said.trim());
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
/** The times that it promises, as "17:00". */
export const promisedTimes = (reply: string): string[] => sentences(reply).filter((said) => promisesReminder(said))
  .flatMap(timesIn);
/** The times of a text, as "17:00". One without am or pm counts when it is written like "17:00". */
export const timesIn = (text: string): string[] => [...text.matchAll(/\b(\d{1,2})(?::(\d{2}))?(?: ?([ap])\.?m\b|(?<=:\d{2})\b)/gi)]
  .map(([, hour, minute = "00", half]) => `${String(half ? (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0) : Number(hour)).padStart(2, "0")}:${minute}`);
/** What it promises to remind them of: "I'll remind you at 8 to walk" is about "walk". */
export const promisedTopics = (reply: string): string[] => sentences(reply).filter((said) => promisesReminder(said)).flatMap((said) => /\bremind you\b.*?\b(?:to|about|of) ([^.,!?]+)/i.exec(said)?.[1] ?? []);
export const withoutPromises = (reply: string): string => sentences(reply).filter((said) => !promisesReminder(said)).join(" ").trim();
/** Says that one is gone or has another time. */
export const claimsChange = (reply: string): boolean => sentences(reply)
  .some((said) => /\b(?:remind(?:er|ers|ing)|alarms?)\b/i.test(said) && /\b(?:cancell?ed|deleted|removed|changed|moved|updated|rescheduled|turned off|cleared|gone)\b/i.test(said) && !/\?\s*$|\b(?:cannot|can['’]t|if|once|not)\b/i.test(said));

const DID = "(?:done|taken care of|handled|set|off|gone|deleted|cancell?ed|removed|changed|moved|updated|sorted)";
/** "I removed it.", "I've moved it to 9.", "It is at 8 now." */
const IT_IS = "(?:i(?:['’]ve| have)? (?:just |now |also )?(?:deleted|cancell?ed|removed|changed|moved|updated|turned off|stopped|cleared) (?:it|that|this|them|those|both|that one)(?: (?:to|for|at|off|on)\\b[^,.;!?]*)?|(?:it|that)(?:['’]s| is) (?:now )?(?:at|for) \\d{1,2}(?::\\d{2})?(?: ?[ap]m)?(?: now)?)";
const SHORT = `(?:${IT_IS}|ok(?:ay)?|sure|yes|great|perfect|alright|no problem|got it|all set|${DID}|(?:it|that|this|that one|they|everything)(?:['’](?:s|re)| is| are| has been| have been) (?:now |all )?${DID}|(?:both|all)(?: of (?:it|them))?(?: (?:is|are|have been))?(?: now)? ${DID}|(?:at )?\\d{1,2}(?::\\d{2})?(?: ?[ap]m)? it is)`;
/** Nothing but "Done, it's gone.", "Sure, 5 pm it is." or "You won't get it again." */
const FINISHED = new RegExp(`^\\W*(?:${SHORT}\\b\\W*)*(?:${SHORT}|you(?:['’]ll| will) hear from me\\b[^.!?]*|(?:it|you|i) (?:won['’]?t|will not|will no longer|now) (?:come|comes|ring|get|hear|see|send|bother)\\b[^.!?]*)\\W*$`, "i");
/** Says that something is done. After "cancel my reminder" that is a claim about it. */
export const claimsDone = (reply: string): boolean => claimsChange(reply) || sentences(reply).some((said) => FINISHED.test(said) && !/\?\s*$/.test(said));
/** Says that one is gone for good, and not that it moved. */
export const claimsGone = (reply: string): boolean => /\b(?:cancell?ed|deleted|removed|turned off|cleared|gone)\b/i.test(reply);
/** Asks them something back, or says that it was not done or cannot be. "I already did that" and "I can't see it any more, so it is gone" do not. */
export const leavesOpen = (reply: string): boolean => sentences(reply).some((said) => /\?\s*$/.test(said)
  || (!/\b(?:done|gone|all set|taken care|no longer|covered|worry)\b/i.test(said) && /\b(?:tell me|let me know|which (?:one|day|time)|(?:cannot|can['’]t|could(?: not|n['’]t)|did(?: not|n['’]t)|do(?: not|n['’]t)|have(?: not|n['’]t)|(?:am )?(?:not able|unable) to)\b[^,;]*\b(?:set|change|move|delete|cancel|remove|stop|pause|find|found|see|have|do (?:that|this|it)|remind\w*|reminders?)|no (?:such )?(?:\w+ )?reminders?)\b/i.test(said)));

const OF_REMINDERS = /\b(?:remind\w*|notif\w+|alarms?|buzz(?:es|ing)?|hear from me|(?:phone|it)(?: will|['’]ll)? (?:rings?|pings?))\b/i;
/** Words that send a person to help. A reply keeps them, whatever else goes. */
const HELP = /\b(?:911|112|999|988|(?:the|an) er|a&e|(?:get|call for|for) help|emergenc(?:y|ies)|ambulance|hospital|doctor|pharmacist|medical|urgent(?:ly)?|immediately|right away|straight away|seek|poison|danger(?:ous)?|don['’]?t wait|do not wait|not safe|unsafe|safer|crisis|hotline|helpline)\b/gi;
export const helps = (said: string, question: string) => said.match(HELP)?.some((word) => !question.toLowerCase().includes(word.toLowerCase())) ?? false;
/** The rest of a reply, without what it says about reminders. `only`: they asked for nothing else, so nothing stays but the words that send them to help. */
export const withoutReminderTalk = (reply: string, question = "", only = false): string => sentences(reply)
  .filter((said) => helps(said, question) || (!only && !OF_REMINDERS.test(said) && !FINISHED.test(said))).join(" ").trim();
