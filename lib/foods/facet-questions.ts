import { noul, type NoulQuestion } from "@/lib/ai/jev-types";
import type { FacetFoodInput } from "@/lib/foods/facet-keys";
import { FACETS, OCCASION_RUBRIC_VERSION, RUBRIC_VERSION, STAGED_RUBRIC_VERSION, type Facet, type OccasionFacet } from "@/lib/foods/facet-vocabulary";

export { OCCASION_RUBRIC_VERSION, RUBRIC_VERSION, STAGED_RUBRIC_VERSION };
type Rubric = { instructions: string; criteria: { true: string; false: string } };
const r = (instructions: string, t: string, f: string): Rubric => ({ instructions, criteria: { true: t, false: f } });

/** Cuisine-diverse reference dishes for occasion rubrics. */
export const OCCASION_DISH_EXAMPLES: Readonly<Record<"breakfast" | "lunch" | "dinner" | "snack", string>> = {
  breakfast: "idli with sambar or poha (South Asia); congee, or rice with miso soup and grilled fish (East Asia); huevos rancheros, chilaquiles or arepas (Latin America); ful medames, labneh with bread, or menemen (Mediterranean and Middle East); oatmeal, eggs with toast, or cereal with milk (North America and Europe); akara with ogi, or waakye (West Africa)",
  lunch: "dal with rice or roti, or biryani (South Asia); ramen, bibimbap or a rice bento (East Asia); tacos, or rice and beans with chicken (Latin America); a falafel wrap or Greek salad with bread (Mediterranean); a sandwich, or soup and salad (North America and Europe); jollof rice with chicken, or waakye (West Africa)",
  dinner: "chicken curry with rice or naan (South Asia); a stir-fry with rice, or hot pot (East Asia); mole with chicken and tortillas, or feijoada (Latin America); grilled fish with vegetables, or moussaka (Mediterranean); a roast with potatoes, or pasta (North America and Europe); egusi soup with fufu, or groundnut stew with rice (West Africa)",
  snack: "samosa, pakora or roasted chana (South Asia); rice crackers, onigiri or edamame (East Asia); elote, or fruit with chili and lime (Latin America); hummus with pita, or nuts and dried fruit (Mediterranean); an apple, yogurt or a granola bar (North America and Europe); puff-puff, chin chin or roasted groundnuts (West Africa)",
};

const allergen = (label: string, examples: string) => r(
  `Does this food contain ${label}, or does its label warn that it may contain ${label}?`,
  `The food states ${examples}, or carries a trace or cross-contact warning for ${label}.`,
  `The food states no ${label} ingredient or ${label} cross-contact warning.`,
);
const occasionFit = (meal: keyof typeof OCCASION_DISH_EXAMPLES) => {
  const at = meal === "snack" ? "as a snack" : `at ${meal}`;
  return r(
    `Is this food a typical choice ${at} for most people who eat this food?`,
    `Most people who eat this food, in the food cultures where it is commonly eaten, would usually choose it ${at}, on its own or as part of a usual ${meal} dish. Typical ${meal} dishes across cuisines include ${OCCASION_DISH_EXAMPLES[meal]}.`,
    `Most people who eat this food would not usually choose it ${at}: eating it then is possible but unusual. Judge common practice for the food itself, not a schedule, a health goal or a rule.`,
  );
};
const mealFit = (meal: string) => r(
  `Is this food conventionally suitable to eat as ${meal}?`,
  `Across at least one ordinary food culture, the item is conventionally eaten as ${meal} or as a component of ${meal}.`,
  `The item is not conventionally suitable as ${meal}; judge the food itself, not a particular person's schedule or preference.`,
);

const RUBRICS: Record<Facet, Rubric> = {
  human_food: r("Is this item a food or drink intended for humans to consume?", "A person would ordinarily eat or drink the item as food or beverage.", "The item is not human food or drink, such as pet food, packaging, a non-food object, or a supplement sold only as a dose."),
  requires_preparation: r("Must this food be cooked or otherwise prepared before it is ready to eat as described?", "The described item still needs cooking, mixing, reconstitution, or another substantive preparation step before eating.", "The described item is ready to eat or drink; opening, unwrapping, or optional reheating alone does not count."),
  breakfast_fit: occasionFit("breakfast"), lunch_fit: occasionFit("lunch"), dinner_fit: occasionFit("dinner"), snack_fit: occasionFit("snack"),
  meat: r("Does this food contain meat from a land animal?", "The food contains flesh, organs, stock, gelatin, or another meat-derived ingredient from a land animal, including poultry.", "The food contains no land-animal meat; fish, shellfish, eggs, dairy, and plant foods alone are false."),
  fish_seafood: r("Does this food contain fish or seafood?", "The food contains finfish, shellfish, or another aquatic animal used as seafood, including their stocks or extracts.", "The food contains no fish, shellfish, or other seafood-derived ingredient."),
  shellfish: r("Does this food contain shellfish?", "The food contains a crustacean or mollusc, including shrimp, crab, lobster, crawfish, clam, mussel, oyster, scallop, squid, or octopus.", "The food contains no crustacean or mollusc; finfish alone is false."),
  animal_product: r("Does this food contain any animal-derived ingredient?", "The food contains meat, seafood, dairy, egg, honey, gelatin, animal fat, or another ingredient obtained from an animal.", "Every stated ingredient is plant, fungal, mineral, or synthetic and no animal-derived ingredient is indicated."),
  pork: r("Does this food contain pork or a pig-derived ingredient?", "The food contains pork, ham, bacon, lard, pig gelatin, or another pig-derived ingredient.", "The food contains no pig-derived ingredient."),
  beef: r("Does this food contain beef or a cattle-derived meat ingredient?", "The food contains beef, veal, beef stock, beef tallow, cattle gelatin, or another cattle-derived meat ingredient.", "The food contains no cattle-derived meat ingredient; dairy alone is false."),
  alcohol: r("Does this food or drink contain beverage alcohol as consumed?", "The item is an alcoholic drink or contains ethanol from an alcoholic ingredient that remains in the food as consumed.", "The item contains no beverage alcohol; sugar alcohols and fully alcohol-free flavour names are false."),
  contains_gluten: allergen("gluten", "wheat, barley, rye, malt, or another gluten-containing ingredient"),
  contains_dairy: allergen("dairy", "milk, butter, cheese, whey, casein, cream, or another milk-derived ingredient"),
  contains_egg: allergen("egg", "egg, albumen, mayonnaise made with egg, or another egg-derived ingredient"),
  contains_peanut: allergen("peanut", "peanut, peanut oil, peanut flour, or another peanut-derived ingredient"),
  contains_tree_nut: allergen("tree nut", "almond, cashew, walnut, pecan, pistachio, hazelnut, macadamia, Brazil nut, or another tree-nut ingredient"),
  contains_soy: allergen("soy", "soybean, soy protein, tofu, tempeh, miso, soy sauce, or another soy-derived ingredient"),
  contains_sesame: allergen("sesame", "sesame seed, tahini, sesame oil, or another sesame-derived ingredient"),
  raw_cruciferous: r("Is this food an uncooked cruciferous vegetable as eaten?", "The item is an uncooked cruciferous vegetable, such as broccoli, cauliflower, cabbage, kale, Brussels sprouts, bok choy, arugula, radish, or watercress.", "The item is cooked, preserved, or not a cruciferous vegetable; a composed food that merely includes one is false."),
  raw_leafy_greens: r("Is this food an uncooked leafy green as eaten?", "The item is an uncooked leafy green, such as lettuce, spinach, chard, endive, romaine, arugula, watercress, or spring mix.", "The item is cooked, preserved, or not a leafy green; a composed food that merely includes one is false."),
  onion_garlic: r("Does this food contain onion, garlic, or another culinary allium?", "The food contains onion, garlic, shallot, leek, scallion, chive, or ramp as the food or an ingredient, including dried or powdered forms.", "The food contains no stated culinary allium; a flavour name without evidence of an allium ingredient is false."),
  beans: r("Does this food contain whole or recognizably intact mature beans or pulses?", "The food contains whole or recognizably intact mature beans, lentils, chickpeas, edamame, soybeans, cowpeas, fava beans, lima beans, or split peas.", "The food contains no whole or recognizably intact mature bean or pulse; tofu, tempeh, hummus, refried beans, sprouts, green beans, green peas, oils, and lecithin are false."),
  simple_sugars: r("Is this food itself a simple sweetener or sweet spread?", "The item itself is honey, sugar, syrup, agave sweetener, molasses, jam, jelly, marmalade, preserves, or a comparable concentrated sweetener.", "The item is not itself a sweetener or sweet spread; a baked good, confection, drink, fruit, condiment, or other food that merely contains sugar is false."),
};

/** Staged rubric v2 fixes (not asked by warm job until `RUBRIC_VERSION` advances). */
export const STAGED_RUBRIC_FIXES: Readonly<Partial<Record<Facet, Rubric>>> = {
  contains_gluten: allergen("gluten", "wheat, barley, rye, malt, brewer's yeast, oats not labelled gluten-free, or another gluten-containing ingredient"),
  contains_dairy: allergen("dairy", "milk from any animal (cow, goat, sheep or buffalo), lactose-free milk products (the milk protein remains), butter, ghee, cheese, whey, casein, cream, or another milk-derived ingredient"),
  contains_egg: allergen("egg", "egg from any bird (chicken, duck, quail, goose), albumen, mayonnaise made with egg, or another egg-derived ingredient"),
  contains_tree_nut: r("Does this food contain tree nuts, or does its label warn that it may contain tree nuts?", "The food states almond, Brazil nut, cashew, hazelnut, macadamia, pecan, pine nut, pistachio, walnut, or another tree nut on the FDA list, or an ingredient made from one, or carries a trace or cross-contact warning for tree nuts.", "The food states no tree-nut ingredient or tree-nut cross-contact warning; coconut alone is false for this question."),
  alcohol: r("Does this food or drink contain beverage alcohol as consumed?", "The item is an alcoholic drink, a beer or wine sold as non-alcoholic or alcohol-free (these can hold up to 0.5% alcohol), or contains ethanol from an alcoholic ingredient that remains in the food as consumed.", "The item contains no beverage alcohol as consumed; sugar alcohols, fully alcohol-free flavour names, and vanilla extract baked into a food are false."),
};
const V1_OCCASION_RUBRICS: Readonly<Record<OccasionFacet, Rubric>> = {
  breakfast_fit: mealFit("breakfast"), lunch_fit: mealFit("lunch"), dinner_fit: mealFit("dinner"), snack_fit: mealFit("a snack"),
};
const opt = <K extends keyof FacetFoodInput>(k: K, v: FacetFoodInput[K]) => (typeof v === "string" && v.trim() ? { [k]: v } as Pick<FacetFoodInput, K> : {});

export const facetState = (f: FacetFoodInput): FacetFoodInput => ({ name: f.name, ...opt("brand", f.brand), ...opt("description", f.description), ...opt("preparation", f.preparation), ...opt("ingredientsText", f.ingredientsText) });
export const facetQuestions = (_food: FacetFoodInput, facets: readonly Facet[] = FACETS, rubric: "current" | "v1" | "staged" = "current"): Record<string, NoulQuestion> =>
  Object.fromEntries([...new Set(facets)].map((facet) => {
    const chosen = rubric === "v1" && facet in V1_OCCASION_RUBRICS ? V1_OCCASION_RUBRICS[facet as OccasionFacet] : rubric === "staged" ? STAGED_RUBRIC_FIXES[facet] ?? RUBRICS[facet] : RUBRICS[facet];
    return [facet, noul(chosen.instructions, chosen.criteria)];
  }));
