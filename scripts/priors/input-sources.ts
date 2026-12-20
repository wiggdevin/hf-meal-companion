/** W4 FNDDS-inputs import sources and pinned release identity. */
import { at, SOURCES, type Source } from "@/scripts/priors/sources";

export const FOUNDATION_SOURCE: Source = {
  id: "fdc-foundation-2026-04-30", name: "FoodData Central Foundation Foods (2026-04-30)", kind: "fdc",
  url: "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_csv_2026-04-30.zip", licence: "cc0-1.0",
  terms: "U.S. government work; FoodData Central data are published under CC0 1.0",
  use: "NDB numbers of Foundation foods that FNDDS 2021-2023 recipes name as inputs (W4)",
  files: [at("foundation", "foundation_food.csv")],
};
const w1b = (id: string): Source => {
  const s = SOURCES.find((item) => item.id === id);
  if (!s) throw new Error(`W1b source ${id} is missing`);
  return s;
};
export const INPUT_SOURCES: readonly Source[] = [w1b("fndds-2021-2023"), w1b("fdc-sr-legacy"), FOUNDATION_SOURCE];
export const FNDDS_DIR = at("fndds", "2021-2023");
export const FNDDS_FILES = {
  inputs: at(FNDDS_DIR, "input_food.csv"), codes: at(FNDDS_DIR, "survey_fndds_food.csv"),
  foods: at(FNDDS_DIR, "food.csv"), nutrients: at(FNDDS_DIR, "food_nutrient.csv"),
  nutrientList: at(FNDDS_DIR, "nutrient.csv"), portions: at(FNDDS_DIR, "food_portion.csv"), units: at(FNDDS_DIR, "measure_unit.csv"),
} as const;
export const FNDDS_RELEASE = {
  catalogSource: "fdc_fndds", versionLabel: "2026-09-12",
  zip: at("downloads", "FoodData_Central_survey_food_csv_2024-10-31.zip"),
  zipSha256: "5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c",
} as const;
export const SR_FILES = { foods: at("sr_legacy", "sr_legacy_food.csv"), descriptions: at("sr_legacy", "food.csv") } as const;
