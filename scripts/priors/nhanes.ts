/** Reads NHANES XPT recalls into in-memory frames (never persisted; SEQN never leaves this module). */
import { join } from "node:path";
import { add } from "@/scripts/priors/artifact-io";
import { raw } from "@/scripts/priors/sources";
import { numbers, readXpt, type XptTable } from "@/scripts/priors/xpt";

export type Day = 1 | 2;
export type Sex = "male" | "female";
export type Respondent = {
  release: number; cluster: number; stratum: string; sex: Sex; age: number;
  auditGroup: number; weight: number; foods: Map<string, number>;
};
export type ReleaseFiles = { label: string; demo: string; tot: Record<Day, string>; iff: Record<Day, string>; weight: Record<Day, string> };
export const RELEASES: readonly ReleaseFiles[] = [
  { label: "2017-2020", demo: raw("P_DEMO"), tot: { 1: raw("P_DR1TOT"), 2: raw("P_DR2TOT") },
    iff: { 1: raw("P_DR1IFF"), 2: raw("P_DR2IFF") }, weight: { 1: "WTDRD1PP", 2: "WTDR2DPP" } },
  { label: "2021-2023", demo: raw("DEMO_L"), tot: { 1: raw("DR1TOT_L"), 2: raw("DR2TOT_L") },
    iff: { 1: raw("DR1IFF_L"), 2: raw("DR2IFF_L") }, weight: { 1: "WTDRD1", 2: "WTDR2D" } },
];
export const MIN_AGE = 2;

export function forEachRecallDay(
  ws: string, day: Day, releases: readonly ReleaseFiles[], extraDemo: readonly string[], extraIff: readonly string[],
  handle: (ctx: { release: ReleaseFiles; releaseIndex: number; demo: XptTable; iff: XptTable; weightOf: Map<number, number> }) => void,
): void {
  releases.forEach((release, releaseIndex) => {
    const demo = readXpt(join(ws, release.demo), ["SEQN", "RIDAGEYR", "SDMVPSU", "SDMVSTRA", ...extraDemo]);
    const tot = readXpt(join(ws, release.tot[day]), ["SEQN", `DR${day}DRSTZ`, release.weight[day]]);
    const iff = readXpt(join(ws, release.iff[day]), ["SEQN", `DR${day}IFDCD`, `DR${day}IGRMS`, ...extraIff]);
    const totId = numbers(tot, "SEQN"), status = numbers(tot, `DR${day}DRSTZ`), weight = numbers(tot, release.weight[day]);
    const weightOf = new Map<number, number>();
    for (let i = 0; i < tot.rows; i += 1) if (status[i] === 1 && weight[i] > 0) weightOf.set(totId[i], weight[i]);
    handle({ release, releaseIndex, demo, iff, weightOf });
  });
}
export function loadDay(workspace: string, day: Day, releases = RELEASES): { respondents: Respondent[]; clusters: string[] } {
  const clusters: string[] = [], clusterIndex = new Map<string, number>(), respondents: Respondent[] = [];
  forEachRecallDay(workspace, day, releases, ["RIAGENDR", "RIDRETH3"], [], ({ release, releaseIndex, demo, iff, weightOf }) => {
    const id = numbers(demo, "SEQN"), sex = numbers(demo, "RIAGENDR"), age = numbers(demo, "RIDAGEYR");
    const group = numbers(demo, "RIDRETH3"), psu = numbers(demo, "SDMVPSU"), stratum = numbers(demo, "SDMVSTRA");
    const byId = new Map<number, Respondent>();
    for (let i = 0; i < demo.rows; i += 1) {
      const w = weightOf.get(id[i]);
      if (w === undefined || !(age[i] >= MIN_AGE) || (sex[i] !== 1 && sex[i] !== 2)) continue;
      const ck = `${release.label}:${stratum[i]}:${psu[i]}`;
      if (!clusterIndex.has(ck)) { clusterIndex.set(ck, clusters.length); clusters.push(ck); }
      const r: Respondent = { release: releaseIndex, cluster: clusterIndex.get(ck)!, stratum: `${release.label}:${stratum[i]}`,
        sex: sex[i] === 1 ? "male" : "female", age: age[i], auditGroup: group[i], weight: w / releases.length, foods: new Map() };
      byId.set(id[i], r); respondents.push(r);
    }
    const foodId = numbers(iff, "SEQN"), code = numbers(iff, `DR${day}IFDCD`), grams = numbers(iff, `DR${day}IGRMS`);
    for (let i = 0; i < iff.rows; i += 1) {
      const r = byId.get(foodId[i]);
      if (r && grams[i] > 0 && Number.isFinite(code[i])) add(r.foods, String(code[i]), grams[i]);
    }
  });
  return { respondents, clusters };
}
