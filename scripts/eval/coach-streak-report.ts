import { resolve } from "node:path";
import { mdTable, percentileRank, readJson } from "./_shared";
import { renderEvalManifest, routeFromCoachResponse, unknownManifest } from "./capture-manifest";
import type { CoachCase, CoachCaseCategory, StreakRunConfig, StreakState } from "./coach-streak-state";

function categoryRows(state: StreakState, config: StreakRunConfig, corpus: CoachCase[]): string[][] {
  const byId = new Map(corpus.map((item) => [item.id, item.category]));
  const cats = config.category ? [config.category] : [...new Set(state.turns.map((t) => t.category ?? byId.get(t.caseId))
    .filter((c): c is CoachCaseCategory => c !== undefined))].sort();
  return cats.map((cat) => {
    const turns = state.turns.filter((t) => (t.category ?? byId.get(t.caseId)) === cat);
    let streak = 0;
    for (const t of turns) streak = t.passed ? streak + 1 : 0;
    const fails = state.failures.filter((f) => byId.get(f.caseId) === cat);
    const open = fails.filter((f) => f.status === "open").length;
    const st = config.category === cat ? state.status : open > 0 ? "open" : fails.length > 0 ? "resolved" : "clear";
    return [cat, String(streak), String(turns.length), `${fails.length} (${fails.length - open} resolved, ${open} open)`, st];
  });
}

export function renderReportMarkdown(state: StreakState, config: StreakRunConfig, corpus: CoachCase[]): string {
  const manifest = unknownManifest();
  manifest.routes = state.turns.map((t) => {
    try { return routeFromCoachResponse(String(t.turn), readJson<{ response?: unknown }>(resolve(t.proofPath)).response); }
    catch { return routeFromCoachResponse(String(t.turn), null); }
  });
  const open = state.failures.filter((f) => f.status === "open").length;
  const latRows = (["fast", "llm"] as const).map((p) => {
    const vs = state.turns.filter((t) => t.path === p).map((t) => t.elapsedMs);
    return [p, String(vs.length), String(percentileRank(vs, 0.5) ?? "—"), String(percentileRank(vs, 0.95) ?? "—"),
      `< ${p === "fast" ? 2_000 : 15_000}`];
  });
  const turns = !state.turns.length ? "No turns recorded." : mdTable(
    ["#", "Case", "Path", "Latency ms", "Actions", "Blocks", "Cards", "Result", "Proof"],
    ["---:", "---", "---", "---:", "---", "---", "---:", "---", "---"],
    state.turns.map((t) => [String(t.turn), t.caseId, t.path, String(t.elapsedMs), t.actions.join(", ") || "none",
      t.blocks?.join(", ") || "none", String(t.cards), t.passed ? "pass" : "fail", `\`${t.proofPath}\``])).join("\n");
  const failures = !state.failures.length ? "No failures. No regression tests were needed." : state.failures.map((f) =>
    `### ${f.id} — ${f.caseId}\n\n- Turn JSON: \`${f.proofPath}\`\n- Status: ${f.status}\n`
    + `- Diagnosis: ${f.diagnosis ?? "untriaged"}\n- Resolution: ${f.resolution ?? "pending"}\n`
    + `- Regression test: ${f.regressionTest ? `\`${f.regressionTest}\`` : "not applicable"}`).join("\n\n");
  const blockers = !(state.blockers ?? []).length ? "No setup blockers."
    : (state.blockers ?? []).map((b) => `- ${b.reason} — ${b.resolution ?? "unresolved"}`).join("\n");
  const w = state.warming, ps = state.providerSpend, em = state.evaluation?.mode === "offline"
    ? `re-derived offline from ${state.evaluation.storedTurns ?? state.turns.length} stored turn JSONs; no network or provider calls`
    : "live turns";
  return [`# ${config.title}`, "", `- Terminal state: **${state.status}**`,
    `- Supabase branch: \`${state.branch}\` (shared; not reset or destroyed)`,
    `- Category: **${state.category ?? "all"}**`, `- Seed: \`${state.seed}\``,
    `- Current streak: **${state.streak}/${config.streakTarget}**`,
    `- Total cases run: **${state.totalTurns}/${config.turnLimit}**`,
    `- Failures: **${state.failures.length}** (${state.failures.length - open} resolved, ${open} open)`,
    `- Evaluation: **${em}**`,
    w ? `- Facet warming: **${w.foods} foods, ${w.calls} calls, $${w.costUsd.toFixed(8)}**\n` : "",
    w?.targetLine ? `- Facet warming target: **\`${w.targetLine}\`**\n` : "",
    ps ? `- Provider spend: **$${ps.totalUsd.toFixed(8)}** (${ps.providers.map((p) =>
      `${p.provider}: ${p.calls} calls, $${p.costUsd.toFixed(8)}, ${p.modelIds.join(", ")}`).join("; ")})\n` : "",
    `- Updated: ${state.updatedAt}`, state.blockedReason ? `- Blocker: ${state.blockedReason}\n` : "",
    renderEvalManifest(manifest), "## Category summary", "",
    ...mdTable(["Category", "Current streak", "Turns", "Failures", "Status"],
      ["---", "---:", "---:", "---", "---"], categoryRows(state, config, corpus)), "",
    "## Latency by actual path", "",
    ...mdTable(["Path", "n", "p50 ms", "p95 ms", "Per-turn bound ms"], ["---", "---:", "---:", "---:", "---:"], latRows), "",
    "## Turns", "", turns, "", "## Failures and resolutions", "", failures, "", "## Setup blockers", "", blockers, "",
  ].join("\n");
}
