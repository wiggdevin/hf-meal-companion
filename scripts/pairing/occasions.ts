/** Reads NHANES Day 1 adult recalls into in-memory eating occasions (no SEQN/race/sex kept; H1/H5). */
import { ADULT_AGE } from "@/lib/foods/universe/prior";
import type { TemplateKey } from "@/lib/meals/templates";
import { add } from "@/scripts/priors/artifact-io";
import { forEachRecallDay, RELEASES } from "@/scripts/priors/nhanes";
import { numbers } from "@/scripts/priors/xpt";

export const OCCASION_TEMPLATES: Readonly<Record<number, TemplateKey>> = {
  1: "breakfast", 5: "breakfast", 10: "breakfast", 2: "main", 3: "main", 4: "main", 11: "main", 12: "main", 14: "main",
  6: "snack", 13: "snack", 15: "snack", 16: "snack", 17: "snack", 18: "snack",
};
export const OCCASION_RULE = "Day 1 recall, one respondent's foods sharing a recall time and an eating-occasion name; "
  + "breakfast = Breakfast, Brunch, Desayuno; main = Lunch, Dinner, Supper, Almuerzo, Comida, Cena; "
  + "snack = Snack, Merienda, Entre comida, Botana, Bocadillo, Tentempie; drinks and the rest left out";
export type Occasion = {
  respondent: number; release: number; cluster: number; stratum: number;
  weight: number; template: TemplateKey; foods: Map<string, number>;
};
export type OccasionFrame = { occasions: Occasion[]; respondents: number; clusters: number; strata: number };

export function loadOccasions(workspace: string, releases = RELEASES): OccasionFrame {
  const clusters = new Map<string, number>(), strata = new Map<string, number>();
  const byKey = new Map<string, Occasion>(), occasions: Occasion[] = [];
  let respondents = 0;
  forEachRecallDay(workspace, 1, releases, [], ["DR1_020", "DR1_030Z"], ({ release, releaseIndex, demo, iff, weightOf }) => {
    const id = numbers(demo, "SEQN"), age = numbers(demo, "RIDAGEYR");
    const psu = numbers(demo, "SDMVPSU"), stratum = numbers(demo, "SDMVSTRA");
    const person = new Map<number, { index: number; cluster: number; stratum: number; weight: number }>();
    for (let i = 0; i < demo.rows; i += 1) {
      const w = weightOf.get(id[i]);
      if (w === undefined || !(age[i] >= ADULT_AGE)) continue;
      const ck = `${release.label}:${stratum[i]}:${psu[i]}`, sk = `${release.label}:${stratum[i]}`;
      if (!clusters.has(ck)) clusters.set(ck, clusters.size);
      if (!strata.has(sk)) strata.set(sk, strata.size);
      person.set(id[i], { index: respondents++, cluster: clusters.get(ck)!, stratum: strata.get(sk)!, weight: w / releases.length });
    }
    const foodId = numbers(iff, "SEQN"), code = numbers(iff, "DR1IFDCD"), grams = numbers(iff, "DR1IGRMS");
    const time = numbers(iff, "DR1_020"), name = numbers(iff, "DR1_030Z");
    for (let i = 0; i < iff.rows; i += 1) {
      const who = person.get(foodId[i]), template = OCCASION_TEMPLATES[name[i]];
      if (!who || !template || !(grams[i] > 0) || !Number.isFinite(code[i]) || !Number.isFinite(time[i])) continue;
      const key = `${who.index}|${time[i]}|${name[i]}`;
      let occ = byKey.get(key);
      if (!occ) {
        occ = { respondent: who.index, release: releaseIndex, cluster: who.cluster, stratum: who.stratum,
          weight: who.weight, template, foods: new Map() };
        byKey.set(key, occ); occasions.push(occ);
      }
      add(occ.foods, String(code[i]), grams[i]);
    }
  });
  return { occasions, respondents, clusters: clusters.size, strata: strata.size };
}
