/** Service-role p50/p95/n report over client_timings (`pnpm timings [--path X] [--days N]`). */
import { fileURLToPath } from "node:url";
import { summarize, TIMING_PATHS, type StepSummary, type TimingPath } from "@/lib/timing";
import { adminClient } from "@/lib/server/admin";
import { loadEnvLocal } from "./load-env-local";

const PAGE = 1000, HEAD = ["path", "step", "p50", "p95", "n"];
export type TimingSample = { path: string; step: string; ms: number };
export type Args = { path: TimingPath | null; days: number };

export function parseArgs(argv: string[]): Args {
  let path: TimingPath | null = null, days = 7;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--path") {
      const value = argv[++i] ?? "";
      if (!(TIMING_PATHS as readonly string[]).includes(value)) throw new Error(`--path must be one of ${TIMING_PATHS.join(", ")}`);
      path = value as TimingPath;
    } else if (argv[i] === "--days") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1) throw new Error("--days must be a whole number ≥ 1");
      days = value;
    }
  }
  return { path, days };
}

export function renderReport(rows: StepSummary[], days: number): string {
  if (!rows.length) return `No client timings in the last ${days} days.`;
  const table = [HEAD, ...rows.map((r) => [r.path, r.step, String(r.p50), String(r.p95), String(r.n)])];
  const widths = HEAD.map((_, c) => Math.max(...table.map((line) => line[c].length)));
  const lines = table.map((line) => line.map((cell, c) => cell.padEnd(widths[c])).join("  ").trimEnd());
  return [`client_timings — last ${days} days (ms)`, "", ...lines].join("\n");
}

async function readSamples(args: Args): Promise<TimingSample[]> {
  const admin = adminClient(), since = new Date(Date.now() - args.days * 86_400_000).toISOString();
  const out: TimingSample[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = admin.from("client_timings").select("path, step, ms").gte("at", since);
    if (args.path) query = query.eq("path", args.path);
    const { data, error } = await query.order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`client_timings read failed: ${error.message}`);
    const page = (data ?? []) as TimingSample[];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

async function main(): Promise<void> {
  loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  console.log(renderReport(summarize(await readSamples(args)), args.days));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => { console.error(err); process.exit(1); });
}
