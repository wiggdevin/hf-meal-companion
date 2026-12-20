import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import type { FacetFoodInput } from "@/lib/foods/facet-keys";
import { argValue, BATCH_TOKEN_LIMIT, batchByTokens, errMsg, estimateTokens, hasFlag,
  INPUT_USD_PER_MILLION, readJson, REPO_ROOT, runReactServerChild, writeJson, writeText } from "./_shared";
import type { Answers, CalibrationReport, HoldoutItem } from "./facets-occasion/metrics";

const CHILD_ARG = "--facets-occasion-react-server-child";
const HOLDOUT_PATH = resolve(REPO_ROOT, "scripts/eval/facets-occasion.holdout.json");
const CALIBRATION_PATH = resolve(REPO_ROOT, "lib/foods/occasion-calibration.data.ts");
type Args = { live: boolean; rescore: string | null; out: string; freeze: boolean };

export function parseArgs(argv: readonly string[], today = new Date().toISOString().slice(0, 10)): Args {
  const live = hasFlag(argv, "--live"), rescore = argValue(argv, "--rescore");
  if (live === Boolean(rescore)) throw new Error("Choose exactly one of --live (billed) or --rescore <report.json>");
  return { live, rescore, freeze: hasFlag(argv, "--freeze"),
    out: resolve(REPO_ROOT, argValue(argv, "--out") ?? `docs/evals/${today}-facets-occasion.json`) };
}

async function liveAnswers(items: readonly Pick<HoldoutItem, "id" | "food">[]): Promise<{ answers: Answers; model: string; usd: number }> {
  if (process.env.CI) throw new Error("The occasion eval bills a real key and never runs in CI");
  if (existsSync(resolve(REPO_ROOT, ".env.local"))) loadEnvFile(resolve(REPO_ROOT, ".env.local"));
  const [{ systemOne }, { occasionEvalPayload }, { JEV_MODEL }, { OCCASION_FACET_OF, MEAL_OCCASIONS }] = await Promise.all([
    import("@/lib/ai/typesafe"), import("@/lib/ai/payloads"), import("@/lib/ai/models"), import("@/lib/foods/occasion-gate")]);
  const est = (cases: { id: string; food: FacetFoodInput }[]) => {
    const p = occasionEvalPayload({ items: cases });
    return estimateTokens(JSON.stringify({ state: p.state, questions: p.questions }));
  };
  const batches = batchByTokens(items.map(({ id, food }) => ({ id, food })), BATCH_TOKEN_LIMIT, est);
  const usd = (batches.reduce((s, b) => s + est(b), 0) / 1_000_000) * INPUT_USD_PER_MILLION;
  if (usd >= 1) throw new Error(`Predicted Jev spend $${usd.toFixed(4)} exceeds $1`);
  const answers: Answers = {};
  for (const [i, batch] of batches.entries()) {
    const result = await systemOne(occasionEvalPayload({ items: batch }), { deadlineMs: 20_000 });
    if (!result) throw new Error(`Jev returned no answer for batch ${i + 1}/${batches.length}`);
    for (const item of batch) {
      const own: Partial<Record<(typeof MEAL_OCCASIONS)[number], number>> = {};
      for (const occ of MEAL_OCCASIONS) {
        const a = (result as Record<string, { type: string; noul?: number }>)[`${item.id}::${OCCASION_FACET_OF[occ]}`];
        if (a?.type === "noul" && typeof a.noul === "number") own[occ] = a.noul;
      }
      answers[item.id] = own;
    }
    console.log(`judged batch ${i + 1}/${batches.length}: ${batch.length} cases`);
  }
  return { answers, model: JEV_MODEL, usd };
}

export async function run(argv: readonly string[]): Promise<CalibrationReport> {
  const args = parseArgs(argv);
  const [metrics, { rankPlatesGenerator }] = await Promise.all([import("./facets-occasion/metrics"), import("./facets-occasion/plates")]);
  const raw = readFileSync(HOLDOUT_PATH, "utf8"), holdout = metrics.parseHoldout(JSON.parse(raw));
  let answers: Answers, model: string;
  if (args.live) {
    const live = await liveAnswers([...holdout.items, ...holdout.pantry]);
    answers = live.answers; model = live.model; console.log(`predicted spend: $${live.usd.toFixed(5)}`);
  } else {
    const saved = readJson<CalibrationReport>(resolve(REPO_ROOT, args.rescore as string));
    if (saved.kind !== "facets-occasion-calibration" || !saved.answers) throw new Error("Not an occasion calibration report");
    answers = saved.answers; model = saved.model;
  }
  const report = metrics.evaluate(holdout, raw, answers, { model, measuredAt: new Date().toISOString() }, rankPlatesGenerator);
  writeJson(args.out, report);
  if (args.freeze) writeText(CALIBRATION_PATH, metrics.calibrationSource(metrics.storedCalibration(report)));
  console.log(JSON.stringify({ thresholds: report.thresholds, perCuisine: report.perCuisine,
    verdict: report.verdict, out: args.out, froze: args.freeze }, null, 2));
  return report;
}

if (!hasFlag(process.argv, CHILD_ARG)) process.exitCode = runReactServerChild(import.meta.url, CHILD_ARG, { cwd: REPO_ROOT });
else run(process.argv.slice(2).filter((a) => a !== CHILD_ARG))
  .then((r) => { process.exitCode = r.verdict.passes ? 0 : 1; })
  .catch((e: unknown) => { console.error(errMsg(e)); process.exitCode = 1; });
