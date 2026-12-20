/** W1b input source list, licence allowlist, withheld/excluded sources and licence check. */
export const at = (...segments: string[]): string => segments.join("/");
export const raw = (name: string): string => at("raw", `${name}.xpt`);
export type SourceKind = "nhanes" | "fndds" | "fdc";
export const CLEARED_LICENCES = ["public-domain", "cc0-1.0", "cc-by-4.0", "nchs-dua"] as const;
export type LicenceId = (typeof CLEARED_LICENCES)[number];
export type Source = {
  id: string; name: string; kind: SourceKind; url: string;
  licence: LicenceId; terms: string; use: string; files: readonly string[];
};
export type Withheld = { id: string; name: string; reason: string };
export type LicenceFinding = { source: string; problem: string };

const CDC = "https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public", FDC = "https://fdc.nal.usda.gov/fdc-datasets";
const FDC_TERMS = "U.S. government work; FoodData Central data are published under CC0 1.0";
const NCHS_TERMS = "NCHS public-use data; statistical reporting and analysis only; no attempt to "
  + "identify anyone; no linkage to identifiable data (NCHS data user agreement)";
const NHANES_USE = "Day 1 individual foods, totals and demographics: the pooled prior; Day 2 sensitivity only";
const fnddsCsvs = (d: string) => [at("fndds", d, "input_food.csv"), at("fndds", d, "survey_fndds_food.csv")];
const src = (id: string, name: string, kind: SourceKind, url: string, use: string, files: readonly string[]): Source => ({
  id, name, kind, url, licence: kind === "nhanes" ? "nchs-dua" : "cc0-1.0",
  terms: kind === "nhanes" ? NCHS_TERMS : FDC_TERMS, use, files,
});

export const SOURCES: readonly Source[] = [
  src("nhanes-2017-2020", "NHANES/WWEIA August 2017-March 2020 pre-pandemic", "nhanes", `${CDC}/2017/DataFiles/`,
    NHANES_USE, ["P_DEMO", "P_DR1TOT", "P_DR1IFF", "P_DR2TOT", "P_DR2IFF"].map(raw)),
  src("nhanes-2021-2023", "NHANES/WWEIA August 2021-August 2023", "nhanes", `${CDC}/2021/DataFiles/`,
    NHANES_USE, ["DEMO_L", "DR1TOT_L", "DR1IFF_L", "DR2TOT_L", "DR2IFF_L"].map(raw)),
  src("fndds-2021-2023", "FNDDS 2021-2023 (FoodData Central survey foods, 2024-10-31)", "fndds",
    `${FDC}/FoodData_Central_survey_food_csv_2024-10-31.zip`,
    "Ingredient grams for 2021-2023 food codes; the FNDDS code hierarchy for tax; dish lists for ctx (W4)", fnddsCsvs("2021-2023")),
  src("fndds-2019-2020", "FNDDS 2019-2020 (FoodData Central survey foods, 2022-10-28)", "fndds",
    `${FDC}/FoodData_Central_survey_food_csv_2022-10-28.zip`,
    "Ingredient grams for 2017-March 2020 food codes (first lookup)", fnddsCsvs("2019-2020")),
  src("fndds-2017-2018", "FNDDS 2017-2018 (FoodData Central survey foods, 2020-10-30)", "fndds",
    `${FDC}/FoodData_Central_survey_food_csv_2020-10-30.zip`,
    "Ingredient grams for 2017-2018 food codes not in FNDDS 2019-2020 (second lookup)", fnddsCsvs("2017-2018")),
  src("fdc-sr-legacy", "FoodData Central SR Legacy (2018-04)", "fdc",
    `${FDC}/FoodData_Central_sr_legacy_food_csv_2018-04.zip`,
    "SR numbers of universe items (crosswalk) and nutrient profiles (the nutr term)",
    [at("sr_legacy", "sr_legacy_food.csv"), at("sr_legacy", "food_nutrient.csv")]),
];
export const WITHHELD: readonly Withheld[] = [
  { id: "ahn-2011", name: "Ahn et al. 2011 flavor network (Scientific Reports 1:196)",
    reason: "CC BY-NC-SA 3.0 (non-commercial; nature.com/articles/srep00196, read 2026-10-06), not CC BY 4.0. "
      + "comp is absent until owner ruling; ctx uses FNDDS dish lists (W4)." },
  { id: "uk-biobank-liking", name: "UK Biobank food-liking aggregates (May-Wilson et al. 2022)",
    reason: "Reuse terms of supplementary files not confirmed (Q2); like is absent." },
  { id: "foodon", name: "FoodOn ontology", reason: "Not mapped in v1; tax uses FNDDS hierarchy and SR group." },
  { id: "flavorgraph", name: "FlavorGraph embeddings", reason: "Held pending upstream recipe rights check (D10, Q2)." },
];
export const EXCLUDED_SOURCES: readonly { name: string; pattern: RegExp }[] = ([
  ["FlavorDB", /flavou?r\s*-?db/i], ["FooDB", /foodb/i], ["Recipe1M+", /recipe\s*-?1m/i], ["RecipeNLG", /recipe\s*-?nlg/i],
  ["Instacart", /instacart/i], ["Kilts NielsenIQ", /kilts|nielsen\s*iq|nielseniq/i],
  ["Food.com", /food\.com|food-com|foodcom/i], ["FlavorGraph", /flavou?r\s*-?graph/i],
] as const).map(([name, pattern]) => ({ name, pattern }));

export function licenceFindings(sources: readonly { id: string; name: string; url: string; licence: string }[],
  nchsCleared: boolean): LicenceFinding[] {
  return sources.flatMap((s) => {
    const text = `${s.id} ${s.name} ${s.url}`;
    const out = EXCLUDED_SOURCES.filter((ex) => ex.pattern.test(text))
      .map((ex) => ({ source: s.id, problem: `excluded source: ${ex.name}` }));
    if (!(CLEARED_LICENCES as readonly string[]).includes(s.licence)) {
      out.push({ source: s.id, problem: `licence not cleared for commercial use: ${JSON.stringify(s.licence)}` });
    } else if (s.licence === "nchs-dua" && !nchsCleared) {
      out.push({ source: s.id, problem: "NCHS data user agreement without the verified NHANES ruling" });
    }
    return out;
  });
}
