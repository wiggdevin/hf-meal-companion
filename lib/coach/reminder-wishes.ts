/** The wishes of one message, each by itself: "put dinner in my calendar and remind me to buy bread at 5" has two. Words only, no model. */
import { tidy } from "@/lib/coach/reminder-time";

const ASIDE = "(?:(?:also|then|please|can you|could you|will you|would you|i (?:want|need|would like) you to) )*";
const BEGINS = "(?:remind|ping|nudge|buzz|notify|alert|wake|text|message|tell|don'?t|set|add|make|create|schedule|plan|book|block|put|save|log|swap|show|give|cancel|delete|remove|stop|clear|move|change|shift|turn|what|which|when|where|who|why|how|is|are|do|does|did|can|should)";
const NEXT = new RegExp(`(?<=[.?!;])\\s+|\\n+|,? (?:and|also|then|plus|but) (?=${ASIDE}${BEGINS}\\b)`, "i");
export const wishesOf = (text: string): string[] => tidy(text).split(NEXT).filter((wish) => /\p{L}|\d/u.test(wish));

const TO_DO = /(\b(?:remind|ping|nudge|buzz|notify|alert|wake|text|message|tell) me\b[^.?!;\n]*?)\b(?:to|about|that)\b.*$/i;
/** "Remind me to put the party in my calendar" without what they want to remember. */
export const withoutTheTask = (wish: string): string => wish.replace(TO_DO, "$1");
const NEW = new RegExp(`^(?:(?:and|then|plus|but) )?${ASIDE}${BEGINS}\\b`, "i");
/** Starts with an order or a question of its own. "I am away tomorrow" goes with the wish before it. */
export const beginsAnew = (wish: string): boolean => NEW.test(wish);
