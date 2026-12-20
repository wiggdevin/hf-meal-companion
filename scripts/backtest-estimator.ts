// Replays synthetic scenarios through the expenditure engine and writes the exit record.
import { mkdirSync, writeFileSync } from "node:fs";
import { BASE_TDEE, intakeErrorScenarios, replayScenario, SCENARIOS, START_DATE, toScenarioDay,
  waterSwingControl } from "@/lib/expenditure.fixtures";
import { ENGINE_VERSION } from "@/lib/expenditure";
import { mdTable } from "./_root-a-cli";

export const [ARTEFACT_MAX_KCAL, STEP_MIN_MOVE_KCAL, STEP_WITHIN_DAYS, RAMP_MAX_KCAL] = [60, 200, 28, 120];
type Runs = ReturnType<typeof replayScenario>;
type ScenarioRuns = { label: string; runs: Runs };
export type BacktestEvidence = { scenarios: ScenarioRuns[]; waterControl: Runs; intakeErrors: ScenarioRuns[] };
const ERROR_KEYS = ["constantBias", "methodSwitch", "randomError", "omittedFat", "falseComplete"] as const;
export function collectBacktestEvidence(): BacktestEvidence {
  const errors = intakeErrorScenarios();
  return {
    scenarios: SCENARIOS.map((s) => ({ label: s.label, runs: replayScenario(s) })),
    waterControl: replayScenario(waterSwingControl()),
    intakeErrors: ERROR_KEYS.map((key) => ({ label: errors[key].label,
      runs: replayScenario(errors[key], { marksStartedOn: key === "falseComplete" ? START_DATE : null }) })),
  };
}
export const recordPath = (today: string): string => `docs/evals/${today}-${ENGINE_VERSION}-backtest.md`;
const onDay = (runs: Runs, day: number) => runs.find((r) => toScenarioDay(r.date) === day)?.result;
const maxDev = (runs: Runs, against: Runs): number => runs.reduce((worst, run) => {
  const base = against.find((r) => r.date === run.date)?.result;
  return base?.tdeeKcal == null || run.result.tdeeKcal == null ? worst : Math.max(worst, Math.abs(run.result.tdeeKcal - base.tdeeKcal));
}, 0);
function verdictRows(ev: BacktestEvidence): unknown[][] {
  const pick = (label: string): Runs => {
    const m = ev.scenarios.find((s) => s.label === label);
    if (!m) throw new Error(`unknown scenario: ${label}`);
    return m.runs;
  };
  const pass = (ok: boolean) => (ok ? "pass" : "**MISS**");
  const water = pick("1.5 kg water swing over 3 days");
  const dev = maxDev(water, ev.waterControl);
  const bad = water.filter((r, i) => r.result.proposalEligible && !ev.waterControl[i].result.proposalEligible).length;
  const d42 = onDay(pick("±0.8 kg on a 28-day cycle"), 42);
  const under = pick("under-logging: 3 qualified days a week");
  const after = under.filter((r) => toScenarioDay(r.date) >= 90);
  const held = after.filter((r) => r.result.status === "held");
  const heldVal = held[0]?.result.tdeeKcal ?? null;
  const sameHeld = held.every((r) => r.result.tdeeKcal === heldVal);
  const step = pick("+250 kcal/day step");
  const [at60, at88] = [onDay(step, 60)?.tdeeKcal ?? null, onDay(step, 60 + STEP_WITHIN_DAYS)?.tdeeKcal ?? null];
  const move = at60 !== null && at88 !== null ? at88 - at60 : null;
  const rampWorst = pick("+15 kcal/day/week ramp").reduce((w, r) => {
    if (!r.result.proposalEligible || r.result.tdeeKcal === null) return w;
    const d = toScenarioDay(r.date);
    return Math.max(w, Math.abs(r.result.tdeeKcal - (BASE_TDEE + (d >= 60 ? ((d - 60) * 15) / 7 : 0))));
  }, 0);
  return [
    ["1a water swing", `< ${ARTEFACT_MAX_KCAL} kcal vs control`, `${Math.round(dev)} kcal; bad nights: ${bad}`,
      pass(dev < ARTEFACT_MAX_KCAL && bad === 0)],
    ["1b/6 28-day cycle — day 42 range contains truth", `[low, high] ⊇ {${BASE_TDEE}}`,
      `[${d42?.tdeeLowKcal ?? "n/a"}, ${d42?.tdeeHighKcal ?? "n/a"}]`,
      pass(d42?.tdeeLowKcal != null && d42?.tdeeHighKcal != null && d42.tdeeLowKcal <= BASE_TDEE && d42.tdeeHighKcal >= BASE_TDEE)],
    ["2 under-logging", "ends held; single held value; no burn_in after day 90",
      `day 119 ${onDay(under, 119)?.status ?? "n/a"}; held ${heldVal}; consistent: ${sameHeld}`,
      pass(onDay(under, 119)?.status === "held" && sameHeld && !after.some((r) => r.result.status === "burn_in"))],
    [`3a +250 kcal step by day ${60 + STEP_WITHIN_DAYS}`, `≥ +${STEP_MIN_MOVE_KCAL} kcal vs day 60`,
      `day 60: ${at60}, day ${60 + STEP_WITHIN_DAYS}: ${at88}, move ${move ?? "n/a"} kcal`,
      pass(move !== null && move >= STEP_MIN_MOVE_KCAL)],
    ["3b/12 +15 kcal/day/week ramp", `eligible nights within ${RAMP_MAX_KCAL} kcal`,
      `worst error ${Math.round(rampWorst)} kcal`, pass(rampWorst < RAMP_MAX_KCAL)],
  ];
}
export function renderRecord(today: string, ev = collectBacktestEvidence()): string {
  const scenarios = ev.scenarios.map(({ label, runs }) => {
    const last = runs.at(-1)?.result;
    return [label, last?.status ?? "n/a", last?.tdeeKcal ?? "n/a", last?.phase ?? "n/a",
      last?.dataWeight?.toFixed(2) ?? "n/a", [...new Set(runs.map((r) => r.result.status))].sort().join(", ")];
  });
  const errors = ev.intakeErrors.map(({ label, runs }) => {
    const mature = runs.filter((r) => toScenarioDay(r.date) >= 42);
    const last = runs.at(-1)?.result?.tdeeKcal ?? null;
    const errs = mature.map((r) => r.result.tdeeKcal).filter((v): v is number => v !== null).map((v) => v - BASE_TDEE);
    return [label, last ?? "n/a", last === null ? "n/a" : last - BASE_TDEE,
      `[${Math.min(...errs)}, ${Math.max(...errs)}]`, `${mature.filter((r) => r.result.proposalEligible).length}/${mature.length}`];
  });
  return [`# Estimator backtest: ${today}`, "",
    `Engine \`${ENGINE_VERSION}\`. Synthetic replay from \`lib/expenditure.fixtures.ts\` (prior 2,130 / BMR 1,372 kcal).`, "",
    ...mdTable(["Scenario", "Final status", "Final TDEE", "Final phase", "Final data weight", "Statuses seen"], scenarios), "",
    "## Verdict (measured)", "", ...mdTable(["Claim", "Bound", "Measured", "Result"], verdictRows(ev)), "",
    "## Intake-error propagation (WP3)", "",
    "Offline numerical probes, not clinical validation (true intake/expenditure 2,130 kcal/day, 120d; mature days 42–120).", "",
    ...mdTable(["Scenario", "Final TDEE", "Final error vs true TDEE", "Mature error interval, kcal/day",
      "Mature proposal-eligible nights"], errors), "",
    "H2 holds under fixed synthetic assumptions: constant bias shifts learned TDEE; a method switch creates a false step.",
    "Historical: `docs/evals/2026-09-20-exp-2.0.0-backtest.md`, `docs/estimator-backtest-2026-09-12.md`."].join("\n").trimEnd() + "\n";
}
if (process.argv[1]?.includes("backtest-estimator")) {
  const [today, doc] = [new Date().toISOString().slice(0, 10), renderRecord(new Date().toISOString().slice(0, 10))];
  const output = recordPath(today);
  mkdirSync("docs/evals", { recursive: true });
  writeFileSync(output, doc, "utf8");
  console.log(`wrote ${output}\n${doc.split("\n").slice(-12).join("\n")}`);
}
