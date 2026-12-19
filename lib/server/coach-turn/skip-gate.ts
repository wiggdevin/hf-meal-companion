/** Pure gate ensuring `skip_slot` only runs after a prior-turn offer with explicit yes confirmation. */
import type { CoachAction } from "@/lib/coach/actions";
import { slotName } from "@/lib/coach/actions/copy";

const YES = /^\W*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please\s+do|do it|go ahead|sounds good|confirm(?:ed)?|skip(?:\s+(?:it|that|and|meal|dinner|lunch|breakfast|supper)\b)?)\b/i;
const BUT_NO = /\b(?:don['’]?t|do not|leave (?:it|my plan)|keep (?:it|my plan)|no skip|no(?! (?:problem|worries)\b)|nope|nah|not|but|instead|wait|cancel)\b/i;
const MEAL_WORDS = /\b(?:breakfast|lunch|dinner|supper)\b/gi;
const NEGATED = /\b(?:don['’]?t|do not|not|never|no need to|won['’]?t|wouldn['’]?t|shouldn['’]?t|can['’]?t|cannot|rather not|avoid|instead of)\b/i;
const OFFER_VERB = /\b(?:I can|I could|I['’]ll|I will|I['’]d|let me|want me to|shall I|should I|happy to)\b/i;
const SKIP_CLAIM = /(?:^\s*|\bI(?:['’]ve| have| just)?\s+|\b(?:has|have|is|was)\s+(?:been\s+|now\s+)?)(?:skipped|cleared)\b/i;

export const SKIP_NOT_CONFIRMED = "I have not skipped that meal. I skip one only after you say yes to the skip I offer with its numbers.";
export type SkipGateInput = { actions: CoachAction[]; userText: string; lastCoachMessage: string | null; previewedThisTurn: boolean };
export const isExplicitYes = (text: string): boolean => YES.test(text) && !BUT_NO.test(text);
export const claimsSkip = (text: string): boolean => SKIP_CLAIM.test(text);

export function confirmsSkip(text: string, slot: string, offer: string | null): boolean {
  if (!isExplicitYes(text)) return false;
  const own = slotName(slot).toLowerCase();
  for (const m of text.matchAll(/\bmeal\s*(\d)\b/gi)) if (`meal ${m[1]}` !== own) return false;
  const offered = new Set([...(offer ?? "").matchAll(MEAL_WORDS)].map((m) => m[0].toLowerCase()));
  return ![...text.matchAll(MEAL_WORDS)].some((m) => !offered.has(m[0].toLowerCase()));
}

export function offeredSkip(message: string | null, slot: string): boolean {
  if (!message) return false;
  const mention = new RegExp(`\\bskip(?:ping)?\\s+(?:your\\s+|the\\s+)?${slotName(slot).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "i");
  const endsInQuestion = /\?\s*$/.test(message.trim());
  return message.split(/(?<=[.!?])\s+/).some((sentence) => {
    const match = mention.exec(sentence);
    if (!match) return false;
    const clause = sentence.slice(0, match.index).split(/[,;:—–]/).at(-1) ?? "";
    if (NEGATED.test(clause)) return false;
    // Imperative offers must end their own sentence in "?".
    return /^skip\b/i.test(sentence.trim()) ? /\?\s*$/.test(sentence) : OFFER_VERB.test(clause) && (/\?\s*$/.test(sentence) || endsInQuestion);
  });
}

export function gateSkips(input: SkipGateInput): { actions: CoachAction[]; dropped: boolean } {
  const actions = input.actions.filter((a) => a.kind !== "skip_slot"
    || (!input.previewedThisTurn && offeredSkip(input.lastCoachMessage, a.slot) && confirmsSkip(input.userText, a.slot, input.lastCoachMessage)));
  return { actions, dropped: actions.length !== input.actions.length };
}
