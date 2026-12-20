import { loadEnvFile } from "node:process";
import { errMsg, hasFlag, readJson, redactValues, REPO_ROOT, runReactServerChild, writeText } from "./_shared";
import type { EvalCase, Usage } from "./jev-facets/types";

const CHILD_ARG = "--jev-facets-react-server-child";

export function loadCases(path: string): EvalCase[] {
  const parsed = readJson<EvalCase[]>(path);
  if (!Array.isArray(parsed)) throw new Error(`${path} is not an array`);
  for (const item of parsed) {
    if (!item.id || !item.food?.name || !item.reason || item.reason.includes("\n")) throw new Error(`Malformed labelled case in ${path}`);
    const overlap = item.labels.confusableAbsent?.filter((f) => item.labels.present.includes(f));
    if (overlap?.length) throw new Error(`${item.id} labels ${overlap.join(", ")} present and confusable-absent`);
  }
  return parsed;
}

export async function run(args: string[]): Promise<{ markdown: string; passing: boolean }> {
  const isReport = hasFlag(args, "--report"), isRefresh = hasFlag(args, "--refresh");
  const isFreeze = hasFlag(args, "--freeze") || hasFlag(args, "--generate");
  if (!isReport && !isFreeze && !isRefresh) throw new Error("Choose --report, --freeze, or --refresh");
  if (isReport && (isFreeze || isRefresh)) throw new Error("--report is read-only and cannot be combined with a write mode");
  if (isRefresh && !process.env.TYPESAFE_API_KEY) loadEnvFile(".env.local");
  const [types, payload, cacheIo, scoring, reporting] = await Promise.all([
    import("./jev-facets/types"), import("./jev-facets/payload"), import("./jev-facets/cache"),
    import("./jev-facets/scoring"), import("./jev-facets/report")]);
  const cases = { dev: loadCases(types.DEV_PATH), holdout: loadCases(types.HOLDOUT_PATH) };
  const all = [...cases.dev, ...cases.holdout];
  const [{ FACETS }, devB, holdB] = await Promise.all([
    import("@/lib/foods/facets"), payload.batchesFor(cases.dev, "dev"), payload.batchesFor(cases.holdout, "holdout")]);
  let usage: Usage = { inputTokens: 0, outputTokens: 0, requests: 0 };
  const cache = isRefresh
    ? await cacheIo.refreshCache([...devB, ...holdB], all).then((r) => { usage = r.usage; return r.cache; })
    : cacheIo.readCache(all);
  const observed = scoring.observations(cases, cache, FACETS);
  const thresholds = isFreeze ? scoring.deriveThresholds(observed) : scoring.frozenThresholds();
  const report = reporting.reportSource(observed, thresholds, cache.model, usage, {
    dev: types.evaluatedCases(cases.dev).length, holdout: types.evaluatedCases(cases.holdout).length,
    operational: all.filter((i) => i.operationalCase).length, privacy: all.filter((i) => i.privacyCanary).length,
  });
  if (isFreeze) {
    writeText(types.THRESHOLDS_PATH, scoring.tsSource(FACETS, thresholds, cache.model));
    writeText(types.REPORT_PATH, report.markdown);
  }
  console.log(report.markdown);
  return report;
}

if (!hasFlag(process.argv, CHILD_ARG)) process.exitCode = runReactServerChild(import.meta.url, CHILD_ARG, { cwd: REPO_ROOT });
else run(process.argv.slice(2)).then((r) => { process.exitCode = r.passing ? 0 : 1; })
  .catch((e: unknown) => { console.error(redactValues(errMsg(e), [process.env.TYPESAFE_API_KEY])); process.exitCode = 1; });
