/** `write_target_revision` RPC payload for the streak fixture account (grams mode, moderate/recomp). */
export const targetRevisionFixture = (effectiveFrom: string) => ({
  effective_from: effectiveFrom, target_source: "derived", mode: "grams" as const,
  training_macros: { kcal: 2100, protein: 130, carbs: 240, fat: 69 },
  rest_macros: { kcal: 1893, protein: 130, carbs: 165, fat: 69 },
  input_weight_kg: 60, input_weight_source: "onboarding",
  input_training_weekdays: [1, 3, 4, 5], input_activity_level: "moderate",
  input_goal: "recomp", formula_name: "coach-streak-fixture",
  kcal_min: 1650, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100,
});
