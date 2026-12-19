import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { HAS_BRANCH } from "../helpers/supabase";
import { HAS_DB } from "./fixtures";

export const MISS_QUERIES = ["canned albacore", "eggs", "white rice", "sweet potato", "salmon", "scallops",
  "carrot", "pumpkin puree", "rotisserie chicken", "chicken thigh roasted", "white rice cooked",
  "chkn brst", "sweet potatoe", "salmom"];
export function readSynonymsCsv(): { term: string; expansion: string; source: string }[] {
  const lines = readFileSync("docs/catalog/synonyms.csv", "utf8").trim().split("\n");
  expect(lines[0]).toBe("term,expansion,source");
  return lines.slice(1).map((line) => {
    const [term, expansion, source, ...rest] = line.split(",");
    expect(rest).toHaveLength(0);
    return { term, expansion, source };
  });
}
export const synonymMap = (): Map<string, string> => new Map(readSynonymsCsv().map((r) => [r.term, r.expansion]));
export const HAS_SQL = HAS_BRANCH && HAS_DB;
export const RUN_CATALOG = HAS_BRANCH && HAS_DB && process.env.CATALOG_ACTIVE === "1";
export type Hit = { catalog_food_id: number; description: string; source: string; score: number;
  f_lexical: number; f_trigram: number; f_brand: number; f_prep: number; f_prior: number; f_quality: number; f_eats: number };
