/** Manual TypeSafe Jev batch for `pair_plausibility` labels (bills API key; never runs in CI). */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import type { PairItem } from "@/lib/foods/pairing/questions";
import { labelKey, labelsFor, mergeLabels, missingItems, readStore, storeText, writeStore } from "@/scripts/pairing/labels";
import { fixedPairs, holdoutCandidates, platePatterns, reproducibilitySample, toItem } from "@/scripts/pairing/pairs";
import { fmt, mdTable, mean, sha256, sum } from "@/scripts/priors/artifact-io";

const CHILD_ARG = "--pair-labels-react-server-child", ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const BATCH_TOKEN_LIMIT = 12_000, INPUT_USD_PER_MILLION = 0.042, SAMPLE_LIMIT = 60, DEADLINE_MS = 20_000;
export const REPRO_REPORT = "docs/pairing/w1c-jev-reproducibility.md";
type Args = { items: "sample" | "holdout" | "all"; verify: boolean; maxUsd: number };
export function parseArgs(argv: readonly string[]): Args {
  const val = (flag: string) => { const at = argv.indexOf(flag); return at < 0 ? null : argv[at + 1] ?? null; };
  const items = (val("--items") ?? "sample") as Args["items"];
  if (!["sample", "holdout", "all"].includes(items)) throw new Error("--items is sample, holdout or all");
  const maxUsd = Number(val("--max-usd") ?? (items === "sample" ? "0.05" : "NaN"));
  if (!(maxUsd > 0)) throw new Error(`--items ${items} needs --max-usd <dollars>`);
  return { items, verify: argv.includes("--verify"), maxUsd };
}
export function itemsFor(kind: Args["items"]): PairItem[] {
  const pairs = fixedPairs();
  if (kind === "sample") return reproducibilitySample(pairs).slice(0, SAMPLE_LIMIT);
  if (kind === "holdout") return holdoutCandidates(pairs).map(toItem);
  return [...pairs.map(toItem), ...platePatterns(pairs).map(({ id, anchor, sides, occasion }) => ({ id, anchor, sides, occasion }))];
}
async function ask(items: readonly PairItem[], maxUsd: number) {
  if (process.env.CI) throw new Error("The Jev pair-label batch bills a real key and never runs in CI");
  const [{ systemOne }, { pairPlausibilityPayload }, { JEV_MODEL }] = await Promise.all([
    import("@/lib/ai/typesafe"), import("@/lib/ai/payloads"), import("@/lib/ai/models")]);
  const est = (batch: readonly PairItem[]) => {
    const { state, questions } = pairPlausibilityPayload({ items: batch });
    return Math.ceil(Buffer.byteLength(JSON.stringify({ state, questions }), "utf8") / 4);
  };
  const batches: PairItem[][] = [];
  let pending: PairItem[] = [];
  for (const item of items) {
    if (pending.length && est([...pending, item]) > BATCH_TOKEN_LIMIT) { batches.push(pending); pending = []; }
    pending.push(item);
  }
  if (pending.length) batches.push(pending);
  const usd = sum(batches.map(est)) / 1e6 * INPUT_USD_PER_MILLION;
  if (usd > maxUsd) throw new Error(`Predicted Jev spend $${usd.toFixed(5)} exceeds --max-usd ${maxUsd}`);
  const answers: { item: PairItem; p: number }[] = [];
  for (const [i, batch] of batches.entries()) {
    const res = await systemOne(pairPlausibilityPayload({ items: batch }), { deadlineMs: DEADLINE_MS });
    if (!res) throw new Error(`Jev returned no answer for batch ${i + 1}/${batches.length}`);
    for (const item of batch) {
      const a = (res as Record<string, { type: string; noul?: number }>)[item.id];
      if (a?.type !== "noul" || typeof a.noul !== "number") throw new Error(`no answer for ${item.id}`);
      answers.push({ item, p: a.noul });
    }
    console.log(`asked batch ${i + 1}/${batches.length}: ${batch.length} items`);
  }
  return { answers, model: JEV_MODEL, usd, calls: batches.length };
}
function reproReport(model: string, rows: { id: string; stored: number; again: number }[], hash: string, calls: number, usd: number) {
  const diffs = rows.map((r) => Math.abs(r.stored - r.again));
  return [
    "# W1c Jev pair labels: reproducibility (acceptance 2)", "",
    `Model \`${model}\`, ${rows.length} items, ${calls} calls ($${usd.toFixed(5)}). Hash \`${hash}\`. `
      + `mean |Δp| ${fmt(mean(diffs))}, max ${fmt(Math.max(0, ...diffs))}, ${diffs.filter((v) => !v).length}/${rows.length} identical.`, "",
    ...mdTable(["item", "stored p", "re-asked p"], rows.map((r) => [r.id, fmt(r.stored), fmt(r.again)])), "",
  ].join("\n");
}
export async function run(argv: readonly string[]): Promise<void> {
  const args = parseArgs(argv), envFile = resolve(ROOT, ".env.local");
  if (existsSync(envFile)) loadEnvFile(envFile);
  const { JEV_MODEL } = await import("@/lib/ai/models");
  const items = itemsFor(args.items), store = readStore(), before = sha256(storeText(store));
  if (args.verify) {
    const stored = labelsFor(store, items, JEV_MODEL), live = await ask(items.filter((i) => stored.has(i.id)), args.maxUsd);
    if (sha256(storeText(readStore())) !== before) throw new Error("the label store changed during --verify");
    const rows = live.answers.map(({ item, p }) => ({ id: item.id, stored: stored.get(item.id)!, again: p }));
    mkdirSync(dirname(resolve(ROOT, REPRO_REPORT)), { recursive: true });
    writeFileSync(resolve(ROOT, REPRO_REPORT), reproReport(live.model, rows, before, live.calls, live.usd));
    console.log(`verified ${rows.length} stored items; store unchanged (${before})`);
    return;
  }
  const missing = missingItems(store, items, JEV_MODEL);
  console.log(`${items.length - missing.length} stored, ${missing.length} to ask (model ${JEV_MODEL})`);
  if (!missing.length) { console.log(`store unchanged (${before})`); return; }
  const live = await ask(missing, args.maxUsd), next = mergeLabels(store, live.answers, live.model);
  writeStore(next);
  const unchanged = store.labels.every((l) => next.labels.find((o) => o.key === l.key)?.p === l.p);
  console.log(`stored ${next.labels.length - store.labels.length} new labels; existing unchanged: ${unchanged}; `
    + `${live.calls} call(s), predicted $${live.usd.toFixed(5)}; keys e.g. ${labelKey(live.model, missing[0]).slice(0, 12)}`);
}
if (!process.argv.includes(CHILD_ARG)) {
  const child = spawnSync(process.execPath, [...process.execArgv, "--conditions=react-server",
    fileURLToPath(import.meta.url), CHILD_ARG, ...process.argv.slice(2)], { stdio: "inherit", env: process.env, cwd: ROOT });
  if (child.error) console.error(child.error);
  process.exitCode = child.status ?? 1;
} else {
  run(process.argv.slice(2).filter((arg) => arg !== CHILD_ARG)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1;
  });
}
