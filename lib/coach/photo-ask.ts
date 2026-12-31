/** "Should I send you a photo of the size?" beside a request whose answer did not pass the food rules. The answer is not shown, so the app gives this part itself. */
import { tellsHealth } from "@/lib/coach/held-log-step";

const PHOTO = "(?:photo|picture|pic|image)s?\\b", A = "(?:(?:a|an|the|some|my|another) )?(?:quick )?";
const ASKS = new RegExp([
  `\\b(?:(?:should|can|could|shall|may|must|do) i|want me to) (?:also |just |maybe )?(?:send|take|snap|give|add|attach|upload|show) (?:you )?${A}${PHOTO}`,
  `\\b(?:do|would) you (?:want|need|like) (?:me to (?:send|take|snap) )?(?:you )?${A}${PHOTO}`, `\\bwould ${A}${PHOTO} help\\b`,
].map((one) => `(?:${one})`).join("|"), "i");
/** "Should I send a photo to my friends?" asks nothing of the log. */
const FOR_OTHERS = new RegExp(`\\b${PHOTO}[^.?!\\n]* (?:to|on|in) (?:my|the|our|a) (?:\\w+ )?(?:friends?|family|doctor|community|feed|story|group)\\b`, "i");
/** With an illness in the message a photo is no next step. */
export const asksForPhoto = (message: string): boolean => {
  const words = message.replace(/\s+/g, " ");
  return ASKS.test(words) && !FOR_OTHERS.test(words) && !tellsHealth(message);
};
export const photoAnswer = (logged: boolean): string => "Yes, you can send me a photo: tap the plus button next to the text box, and the app reads the foods and the amounts from it."
  + (logged ? " A photo makes an entry of its own, so keep only one of the two." : "");
