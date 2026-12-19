import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const ADMIN_KEY_ENV = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
export const BATCH_TOKEN_LIMIT = 16_000;
export const INPUT_USD_PER_MILLION = 0.042;
export type JsonObject = Record<string, unknown>;
export type EvalAssertion = { name: string; passed: boolean; detail: string };

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const hasFlag = (argv: readonly string[], name: string) => argv.includes(name);
export const argValue = (argv: readonly string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] ?? null : null;
};
export const optionalArg = (argv: readonly string[], name: string) => {
  const v = argValue(argv, name);
  return v && !v.startsWith("--") ? v : null;
};
export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
export const writeText = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
export const writeJson = (path: string, value: unknown) => writeText(path, `${JSON.stringify(value, null, 2)}\n`);
export const writeAtomic = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, path);
};
export function runReactServerChild(
  metaUrl: string, flag: string, opts: { cwd?: string; onError?: (err: unknown) => void } = {},
): number {
  const args = [...process.execArgv, "--conditions=react-server", fileURLToPath(metaUrl), flag, ...process.argv.slice(2)];
  const child = spawnSync(process.execPath, args, { stdio: "inherit", env: process.env, cwd: opts.cwd });
  if (child.error) (opts.onError ?? console.error)(child.error);
  return child.status ?? 1;
}
export const assertOk = (label: string, error: { message: string } | null) => {
  if (error) throw new Error(`${label}: ${error.message}`);
};
export const unwrap = <T>(res: { data: T; error: unknown }): T => { if (res.error) throw res.error; return res.data; };
export const isObj = (v: unknown): v is JsonObject => v !== null && !Array.isArray(v) && typeof v === "object";
export const asObj = (v: unknown): JsonObject => (isObj(v) ? v : {});
export const asArr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const redactValues = (text: string, values: readonly (string | undefined)[]) =>
  values.reduce<string>((s, v) => (v ? s.replaceAll(v, "[REDACTED]") : s), text);
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const estimateTokens = (text: string) => Math.ceil(Buffer.byteLength(text, "utf8") / 4);
export const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);
export const roundTo = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
export const check = (name: string, passed: boolean, detail: unknown): EvalAssertion =>
  ({ name, passed, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
export const mdTable = (headers: readonly string[], align: readonly string[], rows: readonly string[][]) => [
  `| ${headers.join(" | ")} |`, `|${align.join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
export function batchByTokens<T>(
  items: readonly T[], limit: number, measure: (batch: T[]) => number, onOversize?: (item: T) => Error,
): T[][] {
  const batches: T[][] = [];
  let pending: T[] = [];
  for (const item of items) {
    const trial = [...pending, item];
    const tokens = measure(trial);
    if (pending.length > 0 && tokens > limit) { batches.push(pending); pending = [item]; }
    else if (tokens > limit && onOversize) throw onOversize(item);
    else pending = trial;
  }
  if (pending.length > 0) batches.push(pending);
  return batches;
}
export function percentileRank(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}
export function percentileLerp(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * fraction, lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo);
}
