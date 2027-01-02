/** Pure explicit exclusion & advice-only intent parser shared by server turn coordination and client chat-state superseding. */

export type RoutineExclusions = {
  noWorkout: boolean;
  noMeals: boolean;
  noSupplements: boolean;
  adviceOnly: boolean;
  explicitNoChanges: boolean;
  hasGym: boolean;
  wantsRestMeals: boolean;
  wantsTrainingMeals: boolean;
};

const KEEP_STATE = "(?:alone|as\\s+is|unchanged|the\\s+same|in\\s+place|intact)";
const WORKOUT_NOUN = "(?:workouts?|training|exercises?|sessions?|lifts?|runs?|rides?|gym\\s+plan)";
const MEAL_NOUN = "(?:meals?|food|nutrition|diet|calories|macros|eating|meal\\s+(?:days?|plan|targets?))";
const SUPP_NOUN = "(?:supplements?|pickups?)";

const NO_WORKOUT_RE = new RegExp(
  `\\bleave\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+|scheduled\\s+)?${WORKOUT_NOUN}\\s+${KEEP_STATE}\\b`
  + `|\\b(?:don't|do\\s+not|never|not)\\s+(?:touch|change|edit|modify|alter|adjust|move|skip|rest|cancel|drop|update|mess\\s+with)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+|scheduled\\s+)?${WORKOUT_NOUN}\\b`
  + `|\\bkeep\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+|scheduled\\s+)?${WORKOUT_NOUN}(?:\\s+${KEEP_STATE})?(?=\\s*(?:$|[.,;!?]|\\band\\b|\\bbut\\b))`
  + `|\\b(?:no|without)\\s+(?:workout|training|exercise)\\s+(?:changes?|edits?|adjustments?|updates?|swaps?|modifications?)\\b`
  + `|\\bwithout\\s+(?:changing|touching|editing|modifying|altering|moving|skipping|canceling|cancelling)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+|scheduled\\s+)?${WORKOUT_NOUN}\\b`
  + `|\\b(?:forget|drop|cancel|skip|remove)\\s+(?:the\\s+|that\\s+)?(?:workout|training)\\s+(?:change|edit|proposal|card|rest)\\b`
  + `|\\bmeals?\\s+only\\b|\\bonly\\s+(?:change|update|switch|adjust|use)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?(?:rest[- ]day\\s+|training[- ]day\\s+)?(?:meals?|food|meal\\s+day)\\b`,
  "i",
);

const NO_MEALS_RE = new RegExp(
  `\\bleave\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?${MEAL_NOUN}\\s+${KEEP_STATE}\\b`
  + `|\\b(?:don't|do\\s+not|never|not)\\s+(?:touch|change|edit|modify|alter|adjust|swap|skip|update|mess\\s+with)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?${MEAL_NOUN}\\b`
  + `|\\bkeep\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?${MEAL_NOUN}(?:\\s+${KEEP_STATE})?(?=\\s*(?:$|[.,;!?]|\\band\\b|\\bbut\\b))`
  + `|\\b(?:no|without)\\s+(?:meal|food|nutrition|diet|macro|calorie)\\s+(?:changes?|edits?|swaps?|adjustments?|updates?|modifications?)\\b`
  + `|\\bwithout\\s+(?:changing|touching|editing|modifying|altering|swapping)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?${MEAL_NOUN}\\b`
  + `|\\b(?:forget|drop|cancel|skip|remove)\\s+(?:the\\s+|that\\s+)?(?:meal|food|macro|calorie)\\s+(?:change|edit|proposal|card)\\b`
  + `|\\b(?:workout|training)\\s+only\\b|\\bonly\\s+(?:change|update|switch|adjust|rest|move|skip|shorten)\\s+(?:my\\s+|the\\s+|today(?:'s)?\\s+)?(?:workout|training|session)\\b`,
  "i",
);

const NO_SUPPLEMENTS_RE = new RegExp(
  `\\bleave\\s+(?:my\\s+|the\\s+|pending\\s+)?${SUPP_NOUN}\\s+${KEEP_STATE}\\b`
  + `|\\b(?:don't|do\\s+not|never|not)\\s+(?:touch|change|edit|remove|add|update)\\s+(?:my\\s+|the\\s+|pending\\s+)?${SUPP_NOUN}\\b`
  + `|\\b(?:no|without)\\s+(?:supplement|pickup)\\s+(?:changes?|edits?|updates?)\\b`
  + `|\\bkeep\\s+(?:my\\s+|the\\s+|pending\\s+)?${SUPP_NOUN}(?:\\s+${KEEP_STATE})?(?=\\s*(?:$|[.,;!?]|\\band\\b|\\bbut\\b))`,
  "i",
);

const EXPLICIT_NO_CHANGES_RE = /\b(?:advice|guidance|opinion|thoughts?)\s+only\b|\bjust\s+(?:give\s+me\s+)?(?:advice|guidance|your\s+(?:thoughts?|opinion)|asking|curious|wondering|thinking\s+out\s+loud|tell\s+me\s+what\s+you\s+think)\b|\b(?:don't|do\s+not|never)\s+(?:change|edit|modify|alter|update|apply|save|propose|make)\s+(?:anything|any\s+changes?|my\s+plan)\b|\bno\s+changes?\b|\bwithout\s+(?:making|saving|proposing|applying)\s+(?:any\s+)?changes?\b|\bnever\s*mind\b(?:[^.!?]*\b(?:don't|no\s+change|cancel|nothing)\b|\s*[.!?]*$)/i;

const ADVICE_Q_RE = /\b(?:should\s+i|whether\s+i\s+should|if\s+i\s+should|do\s+you\s+think\s+i\s+should|would\s+you\s+recommend|what\s+should\s+i\s+do|is\s+it\s+(?:better|smart|okay|ok|safe)\s+to|would\s+it\s+be\s+better\s+to)\b/i;

const ROUTINE_IMPERATIVE_RE = /\b(?:go\s+ahead(?:\s+and)?|(?:can|could)\s+you\s+(?:please\s+)?(?:rest|skip|move|shorten|switch|set|use|make|remove|add|mark|change|update|adjust|take\s+it\s+easy)|rest\s+(?:today|my\s+workout)|skip\s+(?:today|my\s+workout)|move\s+(?:my\s+)?workout|shorten\s+(?:my\s+)?workout|take\s+it\s+easy|use\s+(?:rest|training)[- ]day|switch\s+(?:to|my)|set\s+(?:today|my)|make\s+(?:today|my)|remove\s+(?:a\s+|my\s+|the\s+)?(?:pending\s+)?pickup|add\s+\S+\s+to\s+pickup|mark\s+\S+\s+as\s+taken|review\s+a\s+(?:rest|training)\s+day)\b/i;

const HAS_GYM_POS_RE = /\b(?:have|got|with|using|at|near|there(?:'s|\s+is))\s+(?:a\s+|an\s+|full\s+|hotel\s+|access\s+to\s+a\s+)?gym\b|\bgym\s+access\b|\bhotel\s+gym\b|\bfull\s+gym\b/i;
const HAS_GYM_NEG_RE = /\b(?:no|without|don't\s+have|do\s+not\s+have|won't\s+have|will\s+not\s+have|not\s+at|away\s+from|lack)\s+(?:a\s+|any\s+|full\s+|hotel\s+)?gym\b|\bno\s+gym\s+access\b/i;
const WANTS_REST_MEALS_RE = /\b(?:rest[- ]day\s+(?:meals?|food|targets?|macros?)|rest\s+meals?|meals?\s+(?:to|as)\s+rest(?:\s+day)?)\b/i;
const WANTS_TRAINING_MEALS_RE = /\b(?:training[- ]day\s+(?:meals?|food|targets?|macros?)|training\s+meals?|meals?\s+(?:to|as)\s+training(?:\s+day)?)\b/i;

export function parseRoutineExclusions(question: string): RoutineExclusions {
  const q = question.replaceAll("’", "'").replaceAll("‘", "'").trim();
  const explicitNoChanges = EXPLICIT_NO_CHANGES_RE.test(q);
  const clauses = q.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  const hasAdviceClause = clauses.some((c) => ADVICE_Q_RE.test(c));
  const hasImperativeClause = clauses.some((c) => !ADVICE_Q_RE.test(c) && ROUTINE_IMPERATIVE_RE.test(c));
  const adviceOnly = explicitNoChanges || (hasAdviceClause && !hasImperativeClause);

  const afterContrast = q.split(/\b(?:but|though|however)\b/i).slice(1).join(" ");
  const hasGym = HAS_GYM_POS_RE.test(q) && (!HAS_GYM_NEG_RE.test(q) || (HAS_GYM_POS_RE.test(afterContrast) && !HAS_GYM_NEG_RE.test(afterContrast)));

  return {
    noWorkout: NO_WORKOUT_RE.test(q),
    noMeals: NO_MEALS_RE.test(q),
    noSupplements: NO_SUPPLEMENTS_RE.test(q),
    adviceOnly,
    explicitNoChanges,
    hasGym,
    wantsRestMeals: WANTS_REST_MEALS_RE.test(q),
    wantsTrainingMeals: WANTS_TRAINING_MEALS_RE.test(q),
  };
}
