import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { LANES, OPENROUTER_PINS } from "@/lib/ai/lanes";
import { mdTable, REPO_ROOT, sha256 } from "./_shared";

export { sha256 };
const U = "unknown";
export type ObservedRoute = {
  caseId: string; provider: string | null; model: string | null; fallbackUsed: boolean | null;
  source: "response" | "provider-response" | "unknown" | "not_called";
};
export type EvalManifest = {
  version: 1; execution: "offline_inventory" | "live" | "offline_replay"; commitSha: string; dirty: boolean | null;
  promptHash: string; schemaHash: string; sourceFiles: { prompt: string[]; schema: string[] }; hashBasis: string;
  dataset: { path: string; sha256: string }; configuredLanes: typeof LANES | null;
  configuredOpenRouterPins: typeof OPENROUTER_PINS | null; catalogSnapshot: string; routes: ObservedRoute[];
};
const fp = (paths: string[]) => sha256(paths.map((p) => `${p}\n${sha256(readFileSync(resolve(REPO_ROOT, p)))}`).join("\n"));
const git = (args: string[]) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/[\r\n]/g, " ");

export function createEvalManifest(opts: {
  kind: "capture" | "coach"; execution: EvalManifest["execution"]; datasetPath: string;
  routes?: ObservedRoute[]; catalogSnapshot?: string;
}): EvalManifest {
  let commitSha = U, dirty: boolean | null = null;
  try { commitSha = git(["rev-parse", "HEAD"]); dirty = git(["status", "--porcelain", "--untracked-files=normal"]).length > 0; }
  catch { /* outside a checkout */ }
  const isCap = opts.kind === "capture";
  const actions = isCap ? [] : readdirSync(resolve(REPO_ROOT, "lib/coach/actions"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort().map((f) => `lib/coach/actions/${f}`);
  const sourceFiles = {
    prompt: isCap ? ["lib/ai/prompts.ts"] : ["lib/coach/prompt.ts", "lib/coach/registry.ts", ...actions],
    schema: isCap ? ["lib/ai/schemas.ts", "lib/ai/json-schema.ts"] : ["lib/coach/wire.ts", "lib/ai/json-schema.ts", ...actions],
  };
  return {
    version: 1, execution: opts.execution, commitSha, dirty, sourceFiles,
    promptHash: fp(sourceFiles.prompt), schemaHash: fp(sourceFiles.schema),
    hashBasis: "SHA-256 of named prompt/schema source files; not a hash of each serialized live request",
    dataset: { path: opts.datasetPath, sha256: sha256(readFileSync(opts.datasetPath)) },
    configuredLanes: LANES, configuredOpenRouterPins: OPENROUTER_PINS,
    catalogSnapshot: opts.catalogSnapshot ?? U, routes: opts.routes ?? [],
  };
}

export const unknownManifest = (): EvalManifest => ({
  version: 1, execution: "offline_replay", commitSha: U, dirty: null, promptHash: U, schemaHash: U,
  hashBasis: "run metadata was not recorded", sourceFiles: { prompt: [], schema: [] },
  dataset: { path: U, sha256: U }, catalogSnapshot: U, configuredLanes: null, configuredOpenRouterPins: null, routes: [],
});

export function renderEvalManifest(m: EvalManifest = unknownManifest()): string {
  const rows = !m.routes.length ? [["—", "route unknown", U, U, U]] : m.routes.map((r) => [
    cell(r.caseId), r.source === "not_called" ? "not called" : cell(r.provider ?? "route unknown"),
    cell(r.model ?? U), r.fallbackUsed === null ? U : String(r.fallbackUsed), r.source]);
  return [`- Commit SHA: ${m.commitSha}`, `- Working tree dirty (including untracked files): ${m.dirty === null ? U : m.dirty}`,
    `- Prompt hash: ${m.promptHash}`, `- Schema hash: ${m.schemaHash}`, `- Hash basis: ${m.hashBasis}`,
    `- Prompt sources: ${m.sourceFiles.prompt.join(", ") || U}`, `- Schema sources: ${m.sourceFiles.schema.join(", ") || U}`,
    `- Dataset: ${m.dataset.path} (SHA-256 ${m.dataset.sha256})`, `- Catalog snapshot: ${m.catalogSnapshot}`, "",
    ...(m.configuredLanes === null ? ["Configured lanes: unknown", ""] : [
      "Configured lanes in the recorded checkout (not observed routes):", "",
      "```json", JSON.stringify({ lanes: m.configuredLanes, openrouter: m.configuredOpenRouterPins }), "```", ""]),
    ...mdTable(["Case / call", "Observed provider", "Observed model", "Fallback used", "Evidence"],
      ["---", "---", "---", "---", "---"], rows), ""].join("\n");
}

export function routeFromCoachResponse(caseId: string, response: unknown, currentContract = false): ObservedRoute {
  const m = (response as { model?: { provider?: unknown; modelId?: unknown; fellBackBecause?: unknown } } | null)?.model;
  if (!m || m.modelId === "" || typeof m.modelId !== "string" || typeof m.provider !== "string") {
    return { caseId, provider: null, model: null, fallbackUsed: null, source: "unknown" };
  }
  return { caseId, provider: m.provider, model: m.modelId, source: "response",
    fallbackUsed: m.fellBackBecause === "capacity" || m.fellBackBecause === "failed" ? true
      : currentContract && m.fellBackBecause === undefined ? false : null };
}
