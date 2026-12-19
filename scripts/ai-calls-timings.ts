// Provider-side latency summary from ai_calls.latency_ms (read-only; pnpm timings:ai).
import { summarize, type StepSummary } from "@/lib/timing";
import { adminClient } from "@/lib/server/admin";
import { loadEnvLocal } from "./load-env-local";
import { readAllPages, runCli } from "./_root-a-cli";

export type AiCallRow = { purpose: string; provider: string; model_id: string; status: string; latency_ms: number | null };
export type Args = { purpose: string | null; days: number; byModel: boolean };

export function parseArgs(argv: string[]): Args {
  let [purpose, days, byModel]: [string | null, number, boolean] = [null, 7, false];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--purpose") {
      const val = argv[++i] ?? "";
      if (!/^[\w-]+$/.test(val)) throw new Error("--purpose needs a purpose name, e.g. coach or photoToItems");
      purpose = val;
    } else if (argv[i] === "--days") {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1) throw new Error("--days must be a whole number ≥ 1");
      days = val;
    } else if (argv[i] === "--by-model") byModel = true;
  }
  return { purpose, days, byModel };
}

export const toSamples = (rows: AiCallRow[], byModel: boolean) => rows.flatMap((r) => r.latency_ms === null ? [] : [{
  path: byModel ? `${r.purpose} ${r.provider}/${r.model_id}` : r.purpose, step: r.status, ms: r.latency_ms }]);

const HEAD = ["purpose", "status", "p50", "p95", "n"];
export function renderReport(rows: StepSummary[], days: number): string {
  if (!rows.length) return `No ai_calls rows with a latency in the last ${days} days.`;
  const sorted = [...rows].sort((a, b) => a.path.localeCompare(b.path) || a.step.localeCompare(b.step));
  const table = [HEAD, ...sorted.map((r) => [r.path, r.step, String(r.p50), String(r.p95), String(r.n)])];
  const widths = HEAD.map((_, c) => Math.max(...table.map((line) => line[c].length)));
  const lines = table.map((line) => line.map((cell, c) => cell.padEnd(widths[c])).join("  ").trimEnd());
  return [`ai_calls.latency_ms — last ${days} days (ms, provider round trip only)`, "", ...lines].join("\n");
}

runCli(import.meta.url, async (argv) => {
  loadEnvLocal();
  const args = parseArgs(argv);
  const since = new Date(Date.now() - args.days * 86_400_000).toISOString();
  const admin = adminClient();
  const rows = await readAllPages<AiCallRow>(1000, (f, t) => {
    const q = admin.from("ai_calls").select("purpose, provider, model_id, status, latency_ms")
      .gte("created_at", since).not("latency_ms", "is", null);
    return (args.purpose ? q.eq("purpose", args.purpose) : q).order("created_at").order("id").range(f, t);
  });
  console.log(renderReport(summarize(toSamples(rows, args.byModel)), args.days));
});
