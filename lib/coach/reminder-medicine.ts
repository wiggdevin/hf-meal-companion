/** "Remind me to take my medication at 8" needs no doctor (docs/specs/reminders.md). Server only: the list of names is long. */
import { US_MEDICINE_NAMES } from "@/lib/coach/onboarding-safety";
import { asksForReminder, asksToChange, CHANGE, HELLO, speaksOfHarm, speaksOfIllness, THANKS } from "@/lib/coach/reminder-ask";
import { asksToEnd, speaksOfReminders } from "@/lib/coach/reminder-change";
import { anyOf, CLOCK_WORD, tidy, withoutMoments, withoutTimes } from "@/lib/coach/reminder-time";

const MEDICINES = [...US_MEDICINE_NAMES.filter((name) => !name.includes(" ")), ...("mesalamine mesalazine azathioprine prednisone prednisolone infliximab adalimumab vedolizumab budesonide sulfasalazine nsaid insulin metformin "
  + "warfarin lithium statin statins antibiotic antibiotics antidepressant antidepressants medication medications medicine medicines meds pill pills tablet tablets capsule capsules prescription prescriptions inhaler").split(" ")];
const MEDICINE = `(?:${MEDICINES.join("|")}|[a-z]+(?:cillin|mycin|cycline|floxacin))\\b`;
/** With one of these the message is about a medicine, whatever the word lists for the doctor's answer know. */
const NAMED = new RegExp(`\\b${MEDICINE}`, "i");
export const namesMedicine = (text: string): boolean => NAMED.test(tidy(text));
/** "Not to skip my pills" is a good wish. "Stop by the pharmacy" is an errand. */
const LEAVES = anyOf(`(?<!\\b(?:not|never|don'?t)(?: to| let me)? )\\b(?:stop(?! (?:by|at|in|for)\\b)|skip|quit|halve|half(?= (?:of )?my\\b)|double(?! check)(?: up)?|triple|pause|taper|lower|reduce|increase|raise|(?:come|go|get|wean) off|cut (?:down|back|out)(?: on)?)(?: (?!and\\b|then\\b)[a-z]+){0,3} ${MEDICINE}(?! (?:reminder|alarm|alert)s?\\b)`,
  "\\bi(?:'m| am|'ll| will)? (?:stop(?:ping)?|quit(?:ting)?|skip(?:ping)?)(?: taking)? (?:it|them|that|this)\\b", `\\ball\\b[^.?!\\n]*\\b${MEDICINE}[^.?!\\n]*\\b(?:at once|together|in one go|at the same time)\\b`);
/** More than four of them in one go. "10 units of insulin" and "500 mg" are amounts of another kind. */
const MANY = new RegExp(`(?<![\\d.,/])\\b(?:(?:[5-9]|\\d{2,})(?:\\+| ?x\\b)?|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|(?:a )?hundreds?|a (?:dozen|handful|bunch|lot|load)|lots|dozens|handfuls|(?:a|(?:(?:the|my) )?(?:whole|full|entire)) (?:whole |full |entire )?(?:bottle|box|pack|packet|strip))(?: of)?(?: (?!(?:units?|iu|mg|mcg|g|ml|days?|weeks?|hours?|minutes?|and|then|to|take)\\b)[a-z]+){0,2} ${MEDICINE}`, "i");
/** "About 40 ibuprofen" is a number of them, and "at about 8" stays a time. */
const ROUGHLY = new RegExp(`\\b(?:about|around)\\s+(?=\\d|${CLOCK_WORD}\\b)`, "gi");
/** To buy a box of them is an errand. */
const FETCH = /\b(?:buy|order|pick(?:ing)? up|refill|renew|fetch|collect|pack|sort|count|get(?! up\b))\b/i, TAKE = /\b(?:take|swallow|pop|down|eat|have)\b/i;
/** A reminder that no line of ours may confirm: to leave a medicine out or change it, to take many at once, or while something hurts. */
export function risksMedicine(message: string): boolean {
  const text = withoutMoments(message);
  return namesMedicine(text) && (LEAVES.test(text) || speaksOfIllness(text) || (MANY.test(withoutMoments(message.replace(ROUGHLY, ""))) && (TAKE.test(text) || !FETCH.test(text))));
}

/** Every word of the message has to be here. An amount, a symptom, a question or another person is not, and then the doctor's answer comes. */
const PLAIN = new Set([...MEDICINES, ...(
  "vitamin vitamins refill "
  + "doctor doctors dr nurse gi consultant hospital clinic pharmacy pharmacist chemist appointment appt colonoscopy endoscopy biopsy scope blood test crp calprotectin results "
  + "a an the my i s to for of on about that and with before after is it it's when at me have has take get pick collect fetch buy order renew refill bring pack call ring phone email ask see visit go use be up from by "
  + "ready due breakfast lunch dinner supper food water bed bedtime work home gym drink"
).split(" ")]);
const REQUEST = /\b(?:(?:i(?:'d| would)? (?:need|want|like)(?: you)?(?: to)?|(?:(?:do |would )?you )?mind|don'?t let me forget|do not let me forget|make sure (?:that )?i (?:remember|don'?t forget|do not forget)|so (?:that )?i (?:don'?t|do not|won'?t) forget|set|add|make|create|schedule|send|give|remind(?:ing)? me|me|up|an?|another|new|reminders?|alarms?|alerts?|please)\b[\s:,-]*)+/gi;

const CHANGES = new RegExp(`\\b(?:stop reminding me|${CHANGE}|(?:don'?t|do not|never) (?:need|want|remind)|no longer (?:need|want|take)|(?:\\d+|half an?|an?) (?:minutes?|mins?|hours?|hrs?) (?:earlier|later)|any ?more|instead|all|except(?: for)?|ones?|other|now)\\b`, "gi");

/** `answers`: the coach just asked about the reminder that they want, so "my medication at 8 pm" is enough. */
export function remindsOfMedicine(message: string, answers = false): boolean {
  const text = tidy(message).replace(HELLO, "").replace(THANKS, "");
  const changes = asksToChange(text) || (speaksOfReminders(text) && asksToEnd(text) && !asksForReminder(text));
  if (speaksOfHarm(text) || risksMedicine(text) || (!answers && !changes && !asksForReminder(text)) || /\?\s*\S/.test(text)) return false;
  const rest = withoutTimes((changes ? text.replace(CHANGES, " ") : text).replace(REQUEST, " ")).toLowerCase().match(/\p{L}+(?:'\p{L}+)?|\d+|[^\s\p{L}\d.,!?:'-]/gu) ?? [];
  return rest.length > 0 && rest.every((word) => PLAIN.has(word));
}

const ABOUT = /^(?:when|what time|at what time|is|are|do i have|have i|did you (?:set|make|add|save|change|move|delete|cancel)|have you (?:set|changed|moved|deleted)|which|what|how many)\b[^.?!\n]*\b(?:reminders?|alarms?)\b[^.?!\n]*[?.!\s]*$/i;
const ASKED = new Set("when what time is are do did have which how many you i my the a an set make add save changed moved deleted change move delete cancel on off still active there to for about at of it does come comes ring next now reminder reminders alarm alarms".split(" "));
/** "When is my prednisone reminder?" asks about the reminder, and nothing about the medicine: the list is the answer. */
export function asksWhenMedicine(message: string): boolean {
  const text = tidy(message).replace(HELLO, "").replace(THANKS, "");
  return ABOUT.test(text) && namesMedicine(text) && !risksMedicine(text) && (withoutTimes(text).toLowerCase().match(/\p{L}+/gu) ?? []).every((word) => ASKED.has(word) || PLAIN.has(word));
}
