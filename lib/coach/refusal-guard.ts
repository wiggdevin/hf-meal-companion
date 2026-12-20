// Gives one corrective round when a confident planner ask gets a bare generic refusal.
import { FAST_PATH_CONFIDENCE_SUGGEST } from "@/lib/coach/intent";

export type ClassifiedAsk = { intent: string; confidence: number } | null;
const PLANNER_INTENTS: ReadonlySet<string> = new Set(["suggest_options", "plan_meal"]);
const GENERIC_REFUSAL = new RegExp(
  "^(?:(?:i['’]?m|i am)\\s+(?:so\\s+)?(?:sorry|afraid)[,.!]?\\s*(?:but\\s+)?|sorry[,.!]?\\s*(?:but\\s+)?|"
  + "unfortunately,?\\s*)?i\\s*(?:cannot|can ?not|can['’]t|am unable to|['’]m unable to|am not able to)"
  + "\\s+(?:fulfil+|help(?: you)? with|assist(?: you)? with|complete|do|provide|process)"
  + "\\s+(?:that|this|your)(?:\\s+(?:request|one|ask))?(?:\\s+(?:right now|at this time|for you))?[.!]?$", "i",
);

export const REFUSAL_CORRECTION =
  "SYSTEM: Your reply declined with no reason and no tool call. If the person asked for an"
  + " ordinary meal, snack or recipe idea, build it now: call suggest_options (kind \"meal\","
  + " \"snack\" or \"recipe\") or compose_meal, then answer from what it returns. If the request is"
  + " unsafe, harmful or not a meal idea, keep your refusal.";

export const isGenericRefusal = (text: string): boolean => {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= 160 && GENERIC_REFUSAL.test(trimmed);
};
export const isPlannerAsk = (ask: ClassifiedAsk): boolean =>
  ask !== null && PLANNER_INTENTS.has(ask.intent) && ask.confidence >= FAST_PATH_CONFIDENCE_SUGGEST;
export const needsRefusalCorrection = (input: {
  text: string; actionCount: number; answeredToolCalls: number; ask: ClassifiedAsk; alreadyCorrected: boolean;
}): boolean => !input.alreadyCorrected && input.answeredToolCalls === 0 && input.actionCount === 0
  && isGenericRefusal(input.text) && isPlannerAsk(input.ask);
