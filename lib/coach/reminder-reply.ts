/** What the assistant says about reminders (docs/specs/reminders.md): does it promise one, and what stays of the reply when the app says itself what is set? */
import { anyOf } from "@/lib/coach/reminder-time";

const sentences = (reply: string) => reply.replace(/\b([ap])\.m\b\.?/gi, "$1m").split(/(?<=[.!?])\s+|\n+/).filter((said) => said.trim());
const PROMISE = anyOf(
  "\\bi(?:['’]ll| will) (?:(?:remind|notify|ping|nudge|buzz) you\\b(?! (?:that|what|how|why|of)\\b)|alert you (?:at|on|when)|(?:send|give) you an? (?:\\w+ )?(?:reminder|alert|nudge|notification))",
  "\\b(?:reminder|alarm) (?:(?:is|has been|was) (?:now )?)?(?:set|saved|created|added|scheduled)\\b", "\\byou(?:['’]ll| will) get an? (?:\\w+ )?(?:reminder|notification|nudge)\\b",
  "\\bi(?:['’]ve| have)? (?:just )?(?:set|added|created|scheduled|saved)(?: up)? (?:an?|the|your|that)(?: \\w+)? (?:reminder|alarm)\\b");
const DONE = anyOf("^\\W*(?:(?:ok(?:ay)?|sure|done|got it)\\W+)?(?:set|added|created|scheduled|saved)(?: up)? (?:an?|the|your|that)(?: \\w+)? (?:reminder|alarm)\\b",
  "\\bi(?:['’]ve| have)? set (?:it|that|one)\\b", "\\bi(?:['’]ll| will) make sure you (?:don['’]?t|do not) forget\\b");
/**
 * Says that one is set or will come. "Tell me a time and I'll remind you" and "Shall I set a reminder?" promise nothing yet. "Set a reminder
 * on your phone" is advice, unless they `asked` for one.
 */
export const promisesReminder = (reply: string, asked = true): boolean => sentences(reply)
  .some((said) => (PROMISE.test(said) || (asked && DONE.test(said))) && !/\?\s*$/.test(said) && !/\b(?:if|once you|when(?:ever)? you|tell me|say|give me)\b/i.test(said));
/** The times that it promises, as "17:00". */
export const promisedTimes = (reply: string): string[] => sentences(reply).filter((said) => promisesReminder(said))
  .flatMap((said) => [...said.matchAll(/\b(\d{1,2})(?::(\d{2}))? ?([ap])m\b/gi)].map(([, hour, minute = "00", half]) => `${String((Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${minute}`));
export const withoutPromises = (reply: string): string => sentences(reply).filter((said) => !promisesReminder(said)).join(" ").trim();
/** Says that one is gone or has another time. */
export const claimsChange = (reply: string): boolean => sentences(reply)
  .some((said) => /\b(?:remind(?:er|ers|ing)|alarms?)\b/i.test(said) && /\b(?:cancell?ed|deleted|removed|changed|moved|updated|rescheduled|turned off|cleared|gone)\b/i.test(said) && !/\?\s*$|\b(?:cannot|can['’]t|if|once|not)\b/i.test(said));

/** Words that send a person to help. A reply keeps them, whatever else goes. */
const HELP = /\b(?:911|112|999|988|(?:the|an) er|a&e|(?:get|call for|for) help|emergenc(?:y|ies)|ambulance|hospital|doctor|pharmacist|medical|urgent(?:ly)?|immediately|right away|straight away|seek|poison|danger(?:ous)?|don['’]?t wait|do not wait|not safe|unsafe|safer|crisis|hotline|helpline)\b/gi;
const helps = (said: string, question: string) => said.match(HELP)?.some((word) => !question.toLowerCase().includes(word.toLowerCase())) ?? false;
/** The rest of a reply, without what it says about reminders. `only`: they asked for nothing else, so nothing stays but the words that send them to help. */
export const withoutReminderTalk = (reply: string, question = "", only = false): string => sentences(reply)
  .filter((said) => helps(said, question) || (!only && !/\b(?:remind\w*|notif\w+|alarms?)\b|^\W*(?:ok(?:ay)?|sure|done|got it|all set|gone|deleted|changed|moved|(?:it|that|that one)(?:['’]s| is) (?:set|done|gone|deleted|cancell?ed|changed|moved))\W*$/i.test(said))).join(" ").trim();
