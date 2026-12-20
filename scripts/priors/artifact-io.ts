/** Canonical JSON, hashes, sizes, math/table helpers, NCHS gate and build CLI emitter. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { NHANES_RULING_PATH, NHANES_RULING_SHA256 } from "@/lib/foods/universe/prior";

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("canonical: non-finite number");
  return JSON.stringify(value ?? null);
}

export function listJsonText(value: unknown, listKey: string): string {
  if (Array.isArray(value)) return `[\n${value.map(canonical).join(",\n")}\n]\n`;
  if (value && typeof value === "object" && Array.isArray((value as Record<string, unknown>)[listKey])) {
    const { [listKey]: items, ...rest } = value as Record<string, unknown>;
    return `{${canonical(rest).slice(1, -1)},"${listKey}":[\n${(items as unknown[]).map(canonical).join(",\n")}\n]}\n`;
  }
  return `${JSON.stringify(JSON.parse(canonical(value)), null, 2)}\n`;
}

export const artifactText = (value: unknown): string => listJsonText(value, "edges");
export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
export const sha256File = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
export const gzipBytes = (text: string): number => gzipSync(Buffer.from(text), { level: 9 }).length;
export const roundTo = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;
export const roundRate = (v: number): number => Math.min(0.999999, Math.max(0.000001, roundTo(v, 6)));
export const fmt = (v: number, digits = 4): string => v.toFixed(digits);
export const pct = (v: number, digits = 1): string => `${(v * 100).toFixed(digits)} %`;
export const sum = (vals: readonly number[]): number => vals.reduce((s, v) => s + v, 0);
export const mean = (vals: readonly number[]): number => sum(vals) / (vals.length || 1);
export const quantile = (vals: readonly number[], q: number): number => {
  const s = [...vals].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN;
};
export const add = <K>(map: Map<K, number>, key: K, delta: number): void => { map.set(key, (map.get(key) ?? 0) + delta); };
export const readJson = <T = unknown>(p: string): T | null => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null);
export const mdTable = (head: readonly string[], rows: readonly (readonly (string | number)[])[]): string[] => [
  `| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
export function buildGateReason(root: string): "ruling_missing" | "ruling_changed" | null {
  const path = join(root, NHANES_RULING_PATH);
  return !existsSync(path) ? "ruling_missing" : sha256File(path) === NHANES_RULING_SHA256 ? null : "ruling_changed";
}
export const buildGateOpen = (root: string): boolean => buildGateReason(root) === null;
export function sourceReceipts<S extends { id: string; name: string; kind: string; url: string;
  licence: string; terms: string; use: string; files: readonly string[] }>(inputs: readonly S[], ws: string, useOf?: (s: S) => string) {
  return inputs.map((s) => ({ id: s.id, name: s.name, kind: s.kind as S["kind"], url: s.url, licence: s.licence,
    terms: s.terms, use: useOf ? useOf(s) : s.use,
    files: s.files.map((file) => ({ path: file, sha256: sha256File(join(ws, file)) })) }));
}
export function checkOrWrite(dir: string, hash: string, checkOnly: boolean,
  texts: Record<string, string | null>, previous: { artifactHash?: string } | null): void {
  if (checkOnly) {
    const same = previous?.artifactHash === hash;
    console.log(`${same ? "SAME" : "DIFFERENT"} artifact hash ${hash} (committed ${previous?.artifactHash ?? "none"})`);
    process.exit(same ? 0 : 1);
  }
  mkdirSync(dir, { recursive: true });
  for (const [f, t] of Object.entries(texts)) {
    if (t === null) rmSync(join(dir, f), { force: true }); else writeFileSync(join(dir, f), t);
  }
}
