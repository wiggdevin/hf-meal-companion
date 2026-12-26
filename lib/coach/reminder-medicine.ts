/** "Remind me to take my medication at 8" needs no doctor (docs/specs/reminders.md). Server only: the list of names is long. */
import { US_MEDICINE_NAMES } from "@/lib/coach/onboarding-safety";
import { asksForReminder, asksToChange, CHANGE, HELLO, speaksOfHarm, THANKS } from "@/lib/coach/reminder-ask";
import { tidy, withoutTimes } from "@/lib/coach/reminder-time";

/** Every word of the message has to be here. An amount, a symptom, a question or another person is not, and then the doctor's answer comes. */
const PLAIN = new Set([...US_MEDICINE_NAMES.filter((name) => !name.includes(" ")), ...(
  "mesalamine mesalazine azathioprine prednisone prednisolone infliximab adalimumab vedolizumab budesonide sulfasalazine nsaid insulin metformin "
  + "medication medications medicine medicines meds pill pills tablet tablets capsule capsules prescription prescriptions vitamin vitamins inhaler refill "
  + "doctor doctors dr nurse gi consultant hospital clinic pharmacy pharmacist chemist appointment appt colonoscopy endoscopy biopsy scope blood test crp calprotectin results "
  + "a an the my i s to for of on about that and with before after is it it's when at me have has take get pick collect fetch buy order renew refill bring pack call ring phone email ask see visit go use be up from by "
  + "ready due breakfast lunch dinner supper food water bed bedtime work home gym drink"
).split(" ")]);
const REQUEST = /\b(?:(?:i(?:'d| would)? (?:need|want|like)(?: you)?(?: to)?|(?:(?:do |would )?you )?mind|don'?t let me forget|do not let me forget|make sure (?:that )?i (?:remember|don'?t forget|do not forget)|so (?:that )?i (?:don'?t|do not|won'?t) forget|set|add|make|create|schedule|send|give|remind(?:ing)? me|me|up|an?|another|new|reminders?|alarms?|alerts?|please)\b[\s:,-]*)+/gi;

const CHANGES = new RegExp(`\\b(?:stop reminding me|${CHANGE})\\b`, "gi");

/** `answers`: the coach just asked about the reminder that they want, so "my medication at 8 pm" is enough. */
export function remindsOfMedicine(message: string, answers = false): boolean {
  const text = tidy(message).replace(HELLO, "").replace(THANKS, "");
  const changes = asksToChange(text);
  if (speaksOfHarm(text) || (!answers && !changes && !asksForReminder(text)) || /\?\s*\S/.test(text)) return false;
  const rest = withoutTimes((changes ? text.replace(CHANGES, " ") : text).replace(REQUEST, " ")).toLowerCase().match(/\p{L}+(?:'\p{L}+)?|\d+|[^\s\p{L}\d.,!?:'-]/gu) ?? [];
  return rest.length > 0 && rest.every((word) => PLAIN.has(word));
}
