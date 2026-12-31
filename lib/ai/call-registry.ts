/** Runtime registry mapping each model-call purpose to its provider, data class, and payload builder. */
export type DataClass = "D0" | "D1" | "D2";
export type CallProvider = "google" | "typesafe" | "openrouter";
export const CLEARED: Readonly<Record<CallProvider, readonly DataClass[]>> = {
  google: ["D0", "D1", "D2"],
  typesafe: ["D0", "D1"],
  openrouter: ["D0", "D1", "D2"],
};
export type CallSite = { provider: CallProvider; dataClass: DataClass; builder: string };
/** Purposes whose spend reservations count against the background ceiling (never interactive reserve). */
export const BACKGROUND_PURPOSES: ReadonlySet<string> =
  new Set(["weeklyReview", "food_facets", "log_sanity"] satisfies RegisteredPurpose[]);
export const CALL_REGISTRY = {
  "coach-intent": { provider: "typesafe", dataClass: "D1", builder: "intentPayload" },
  "profile-prefs": { provider: "typesafe", dataClass: "D1", builder: "prefsPayload" },
  "profile-taste": { provider: "typesafe", dataClass: "D1", builder: "tastePayload" },
  "coach-verify": { provider: "typesafe", dataClass: "D1", builder: "verifyPayload" },
  "suggest-options": { provider: "typesafe", dataClass: "D1", builder: "suggestPayload" },
  "meal-component-role": { provider: "typesafe", dataClass: "D1", builder: "rolePayload" },
  log_sanity: { provider: "typesafe", dataClass: "D1", builder: "sanityPayload" },
  food_facets: { provider: "typesafe", dataClass: "D1", builder: "facetPayload" },
  jev_facets_eval: { provider: "typesafe", dataClass: "D0", builder: "facetEvalPayload" },
  jev_occasion_eval: { provider: "typesafe", dataClass: "D0", builder: "occasionEvalPayload" },
  day_completeness: { provider: "typesafe", dataClass: "D1", builder: "dayCompletenessPayload" },
  pair_plausibility: { provider: "typesafe", dataClass: "D0", builder: "pairPlausibilityPayload" },
  "shopping-build-rank": { provider: "typesafe", dataClass: "D1", builder: "shoppingRankPayload" },
  coach: { provider: "google", dataClass: "D2", builder: "coachTurnPayload" },
  weeklyReview: { provider: "google", dataClass: "D1", builder: "weeklyReviewPayload" },
  "coach-transcribe": { provider: "google", dataClass: "D2", builder: "transcribePayload" },
  "photoToIdeas-gemini": { provider: "google", dataClass: "D1", builder: "inspirePhotoGeminiPayload" },
  "documentToPlan-gemini": { provider: "google", dataClass: "D2", builder: "documentPlanGeminiPayload" },
  textToItems: { provider: "google", dataClass: "D2", builder: "capturePayload" },
  voiceToItems: { provider: "google", dataClass: "D2", builder: "capturePayload" },
  labelToNutrients: { provider: "google", dataClass: "D1", builder: "capturePayload" },
  photoToItems: { provider: "google", dataClass: "D1", builder: "capturePayload" },
  "social-text-moderation": { provider: "google", dataClass: "D2", builder: "socialTextModerationPayload" },
  "social-vision-moderation": { provider: "google", dataClass: "D2", builder: "socialVisionModerationPayload" },
  lookup: { provider: "google", dataClass: "D1", builder: "lookupPayload" },
  "onboarding-extract": { provider: "google", dataClass: "D1", builder: "onboardingExtractPayload" },
  "coach-openrouter": { provider: "openrouter", dataClass: "D2", builder: "coachOpenRouterPayload" },
  photoToIdeas: { provider: "openrouter", dataClass: "D1", builder: "inspirePhotoPayload" },
  receiptToPrices: { provider: "openrouter", dataClass: "D2", builder: "receiptPayload" },
  documentToPlan: { provider: "openrouter", dataClass: "D2", builder: "documentPlanPayload" },
  "textToItems-openrouter": { provider: "openrouter", dataClass: "D2", builder: "captureOpenRouterPayload" },
  "photoToItems-openrouter": { provider: "openrouter", dataClass: "D1", builder: "captureOpenRouterPayload" },
  "labelToNutrients-openrouter": { provider: "openrouter", dataClass: "D1", builder: "captureOpenRouterPayload" },
  "onboarding-extract-openrouter": { provider: "openrouter", dataClass: "D1", builder: "onboardingExtractOpenRouterPayload" },
  "voiceToItems-openrouter": { provider: "openrouter", dataClass: "D2", builder: "captureOpenRouterPayload" },
  "coach-transcribe-openrouter": { provider: "openrouter", dataClass: "D2", builder: "transcribeOpenRouterPayload" },
} as const satisfies Record<string, CallSite>;
export type RegisteredPurpose = keyof typeof CALL_REGISTRY;
export type PurposeOf<P extends CallProvider> = {
  [K in RegisteredPurpose]: (typeof CALL_REGISTRY)[K]["provider"] extends P ? K : never
}[RegisteredPurpose];
export const isCleared = (provider: CallProvider, dataClass: DataClass): boolean =>
  CLEARED[provider].includes(dataClass);
export function callRefusal(
  purpose: string,
  provider: CallProvider,
  registry: Readonly<Record<string, CallSite>> = CALL_REGISTRY,
  cleared: Readonly<Record<CallProvider, readonly DataClass[]>> = CLEARED,
): string | null {
  const site = Object.hasOwn(registry, purpose) ? registry[purpose] : undefined;
  if (!site) return `purpose '${purpose}' is not in the call registry`;
  if (site.provider !== provider) return `purpose '${purpose}' is registered for ${site.provider}, not ${provider}`;
  if (!cleared[provider].includes(site.dataClass)) return `${provider} is not cleared for ${site.dataClass} (purpose '${purpose}')`;
  return null;
}
