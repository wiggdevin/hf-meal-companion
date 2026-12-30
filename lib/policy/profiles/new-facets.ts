/** Deterministic evaluators for NEW_FACETS (no Jev calls; never clears from missing text). */
import type { NutrientCode } from "@/lib/nutrients/codes";
import type { NewFacet } from "@/lib/foods/facet-vocabulary";
import type { FacetOutcome } from "@/lib/policy/facet-rules";

type NewFacetInput = { text: string; statedFullyCooked?: boolean; nutrientsPerServing?: Readonly<Partial<Record<NutrientCode, number>>> };
type KeywordRule = { kind: "keyword"; present: readonly string[]; generic?: readonly string[]; exclusions?: readonly string[]; defaultPresentUnlessCooked?: boolean; strip?: readonly string[] };
type NewFacetRule = KeywordRule | { kind: "nutrient"; code: NutrientCode; highAt: number; lowAt: number } | { kind: "protein_density"; highAt: number; lowAt: number };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z])${escape(word)}([^a-z]|$)`).test(text);
const kw = (present: string, opts: Omit<KeywordRule, "kind" | "present"> = {}): KeywordRule => ({ kind: "keyword", present: present.split("|"), ...opts });
const RULES: Record<NewFacet, NewFacetRule> = {
  red_meat: kw("beef|veal|pork|ham|bacon|lamb|mutton|goat|venison|deer|bison|rabbit|horsemeat|horse meat|cattle|steak|brisket"),
  poultry: kw("chicken|turkey|duck|goose|quail|poultry"),
  processed_meat: kw("bacon|ham|sausage|hot dog|hotdog|salami|pepperoni|deli meat|luncheon meat|corned beef|jerky|pastrami|chorizo|prosciutto"),
  raw_or_undercooked_animal: kw("sashimi|tartare|ceviche|raw oyster|raw egg|runny egg|rare burger|cookie dough|raw cookie dough|homemade mayo|homemade caesar"),
  unpasteurized: kw("raw milk|unpasteurized|unpasteurised|raw-milk cheese|raw milk cheese|unpasteurized juice|unpasteurized cider|raw cider"),
  high_listeria_risk: kw("deli meat|cold cut|hot dog|dry sausage|fermented sausage|deli-sliced cheese|deli sliced cheese|deli salad|pate|pâté|meat spread|smoked fish|queso fresco|queso blanco|requeson|requesón|raw-milk cheese|raw milk|sprouts|enoki|cut melon", { defaultPresentUnlessCooked: true }),
  high_mercury_fish: kw("king mackerel|marlin|orange roughy|shark|swordfish|tilefish|bigeye tuna|bigeye", { exclusions: ["canned light tuna", "skipjack", "canned tuna", "albacore", "yellowfin"], generic: ["tuna"] }),
  ultra_processed: kw("high fructose corn syrup|hydrogenated oil|emulsifier|artificial flavor|artificial flavour|protein isolate|modified starch|instant noodle|soda|packaged snack"),
  tyramine_rich: kw("cheese|aged cheese|cheddar|parmesan|blue cheese|gorgonzola|camembert|brie|gouda|feta|yogurt|yoghurt|kefir|herring|pickled herring|smoked fish|smoked salmon|lox|liver|liverwurst|pate|pâté|salami|pepperoni|lebanon bologna|summer sausage|dry sausage|fermented sausage|prosciutto|chorizo|soy sauce|miso|fermented tofu|tempeh|natto|sauerkraut|kimchi|pickled|beer|wine|non-alcoholic beer|alcohol-free beer|yeast extract|marmite|vegemite|brewer's yeast|brewers yeast|fava|broad beans|fish sauce|shrimp paste|kombucha", { strip: ["cottage cheese", "cream cheese"] }),
  grapefruit_family: kw("grapefruit|pomelo|pummelo|seville orange|bitter orange|marmalade|tangelo|minneola"),
  star_fruit: kw("star fruit|starfruit|carambola"),
  fava_bean: kw("fava|fava bean|fava beans|broad bean|broad beans|ful medames|foul medames|falafel"),
  aspartame: kw("aspartame|phenylketonurics|contains phenylalanine|nutrasweet"),
  phosphate_additive: kw("phosphate|phosphates|phosphoric|polyphosphate|pyrophosphate|tripolyphosphate|hexametaphosphate|metaphosphate|glycerophosphate"),
  gelatin: kw("gelatin|gelatine|collagen|aspic"),
  honey: kw("honey|honeycomb|bee pollen|royal jelly|propolis"),
  mollusc: kw("clam|clams|mussel|mussels|oyster|oysters|oyster sauce|scallop|scallops|squid|calamari|octopus|snail|snails|escargot|abalone|cuttlefish|conch|whelk|whelks", { strip: ["oyster mushroom", "oyster mushrooms", "oyster cracker", "oyster crackers"] }),
  high_sodium: { kind: "nutrient", code: "sodium", highAt: 460, lowAt: 140 },
  added_sugar: { kind: "nutrient", code: "sugars_total", highAt: 10, lowAt: 5 }, // Proxy: catalog lacks added-sugars code.
  protein_dense: { kind: "protein_density", highAt: 10, lowAt: 5 },
};
const thresholdOutcome = (v: number | undefined, highAt: number, lowAt: number): FacetOutcome =>
  v === undefined || !Number.isFinite(v) ? "unknown" : v >= highAt ? "present" : v <= lowAt ? "absent" : "unknown";
export function evaluateNewFacet(facet: NewFacet, input: NewFacetInput): FacetOutcome {
  const rule = RULES[facet];
  if (rule.kind === "nutrient") return thresholdOutcome(input.nutrientsPerServing?.[rule.code], rule.highAt, rule.lowAt);
  if (rule.kind === "protein_density") {
    const protein = input.nutrientsPerServing?.protein;
    const kcal = input.nutrientsPerServing?.energy_kcal ?? input.nutrientsPerServing?.energy_kcal_calc;
    if (protein === undefined || kcal === undefined || !Number.isFinite(protein) || !Number.isFinite(kcal) || kcal <= 0) return "unknown";
    return thresholdOutcome((protein / kcal) * 100, rule.highAt, rule.lowAt);
  }
  let text = (rule.strip ?? []).reduce((cur, p) => cur.replaceAll(p, " "), input.text.toLowerCase());
  // "yellowfin" excludes the tuna; the sole must not do that for a tuna named beside it.
  const besideSole = facet === "high_mercury_fish" ? text.replace(/(?<![\p{L}\p{N}])yellowfin[\s\p{Pd}]+sole/gu, " ") : text;
  if (hasWord(besideSole, "tuna")) text = besideSole;
  const hits = (words: readonly string[] | undefined) => (words ?? []).some((w) => hasWord(text, w));
  // Check named `present` species before broad exclusions so lower-risk words cannot clear them.
  if (hits(rule.present)) return rule.defaultPresentUnlessCooked && input.statedFullyCooked ? "absent" : "present";
  if (hits(rule.exclusions)) return "absent";
  return hits(rule.generic) ? "present" : "unknown";
}
