import { jsonInit } from "@/lib/client-http";
import { accountFetch, currentAccountOrNull } from "@/lib/device/account";
export const TIMING_PATHS = [
  "barcode", "label", "photo", "voice", "text", "search-log", "meal-log", "coach-turn",
  "coach-action", "plan-chip:choose", "plan-chip:protein", "plan-chip:quick15", "plan-chip:light",
  "plan-chip:on_hand", "plan-chip:surprise",
] as const;
export type TimingPath = (typeof TIMING_PATHS)[number];
export const TIMING_STEPS = [
  "decode", "lookup", "sign", "upload", "propose", "model", "ground", "confirm-shown", "commit",
  "card-visible", "dictation", "attach", "sent", "first-text", "reply-done", "action-applied",
  "action-failed", "action-undone", "server",
] as const;
export type TimingStep = (typeof TIMING_STEPS)[number];
export const TIMINGS_URL = "/api/timings", FLUSH_DELAY_MS = 2000, MAX_BATCH = 50;
// Route cap is 8 KB; split by serialized bytes because long user-agents push 50 rows over.
export const MAX_BATCH_BYTES = 7 * 1024;
const DEVICE_MAX = 120;
export type TimingRow = { run_id: string; path: TimingPath; step: TimingStep; ms: number; at: string; device: string };
export type TimingRun = { readonly path: TimingPath; readonly key: string };
export type StepSummary = { path: string; step: string; p50: number; p95: number; n: number };
type Mark = { step: TimingStep; at: number };
const open = new Map<string, Mark[]>(), known = new Map<string, Map<TimingStep, number>>();
const currentByPath = new Map<TimingPath, string>();
let runSeq = 0, buffer: TimingRow[] = [], flushTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;
const nowMs = (): number => typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now();
const device = (): string => {
  const ua = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent;
  return typeof ua === "string" ? ua.slice(0, DEVICE_MAX) : "unknown";
};
const runFor = (path: TimingPath, run?: TimingRun): TimingRun => {
  if (run) return run;
  const current = currentByPath.get(path);
  return current === undefined ? beginRun(path) : { path, key: current };
};
const clearKey = (path: TimingPath, key: string): void => {
  open.delete(key); known.delete(key);
  if (currentByPath.get(path) === key) currentByPath.delete(path);
};
export function beginRun(path: TimingPath): TimingRun {
  runSeq += 1;
  const run = { path, key: `${path}#${runSeq}` };
  open.set(run.key, []); currentByPath.set(path, run.key);
  return run;
}
export function mark(path: TimingPath, step: TimingStep, run?: TimingRun): TimingRun {
  const mine = runFor(path, run), marks = open.get(mine.key) ?? [];
  const existing = marks.find((m) => m.step === step);
  if (existing) existing.at = nowMs(); else marks.push({ step, at: nowMs() });
  open.set(mine.key, marks);
  return mine;
}
export function markMs(path: TimingPath, step: TimingStep, ms: number, run?: TimingRun): TimingRun {
  const mine = runFor(path, run);
  if (!Number.isFinite(ms)) return mine;
  const map = known.get(mine.key) ?? new Map<TimingStep, number>();
  map.set(step, Math.max(0, Math.round(ms)));
  known.set(mine.key, map);
  return mine;
}
export function measure(
  path: TimingPath, run: string | TimingRun, serverMs?: Partial<Record<TimingStep, number>>, opts: { fetchImpl?: typeof fetch } = {},
): TimingRow[] {
  const closing = typeof run === "string" ? runFor(path) : run;
  const runId = typeof run === "string" ? run : newRunId();
  const marks = open.get(closing.key) ?? [], fixed = known.get(closing.key) ?? new Map<TimingStep, number>();
  clearKey(path, closing.key);
  const endedAt = nowMs(), at = new Date().toISOString(), dev = device();
  const rows: TimingRow[] = marks.map((m, i) => ({
    run_id: runId, path, step: m.step, ms: Math.max(0, Math.round((marks[i + 1]?.at ?? endedAt) - m.at)), at, device: dev,
  }));
  for (const [step, ms] of [...fixed.entries(), ...Object.entries(serverMs ?? {})]) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || rows.some((r) => r.step === step)) continue;
    rows.push({ run_id: runId, path, step: step as TimingStep, ms: Math.max(0, Math.round(ms)), at, device: dev });
  }
  if (rows.length === 0) return rows;
  buffer = [...buffer, ...rows];
  if (buffer.length >= MAX_BATCH) void flushTimings(opts);
  else if (flushTimer === null) flushTimer = setTimeout(() => { flushTimer = null; void flushTimings(opts); }, FLUSH_DELAY_MS);
  return rows;
}
export const buffered = (): TimingRow[] => buffer;
/** Serialized flush chain; best-effort and never re-queues. */
export function flushTimings(opts: { fetchImpl?: typeof fetch } = {}): Promise<void> {
  const run = (inFlight ?? Promise.resolve()).catch(() => {}).then(() => flushOnce(opts));
  const settled = run.catch(() => {}).finally(() => { if (inFlight === settled) inFlight = null; });
  inFlight = settled;
  return settled;
}
async function flushOnce(opts: { fetchImpl?: typeof fetch }): Promise<void> {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
  const rows = buffer;
  if (rows.length === 0) return;
  buffer = [];
  const doFetch = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) { console.warn(`client_timings has no fetch to post with; ${rows.length} rows dropped.`); return; }
  for (const batch of batches(rows)) await post(doFetch, batch);
}
const bodyBytes = (rows: TimingRow[]): number => new TextEncoder().encode(JSON.stringify({ rows })).length;
function batches(rows: TimingRow[]): TimingRow[][] {
  const out: TimingRow[][] = [];
  let current: TimingRow[] = [];
  for (const row of rows) {
    if (bodyBytes([row]) > MAX_BATCH_BYTES) {
      console.warn(`client_timings row too large to post (${bodyBytes([row])} bytes); dropped.`);
      continue;
    }
    const next = [...current, row];
    if (current.length > 0 && bodyBytes(next) > MAX_BATCH_BYTES) { out.push(current); current = [row]; } else current = next;
  }
  if (current.length > 0) out.push(current);
  return out;
}
async function post(doFetch: typeof fetch, rows: TimingRow[]): Promise<void> {
  const h = currentAccountOrNull();
  if (h === null) return;
  try {
    const res = await accountFetch(h, TIMINGS_URL, jsonInit("POST", { rows }, { keepalive: true }), { budget: "timings", fetchImpl: doFetch });
    if (!res.ok) console.warn(`client_timings post refused (${res.status}); ${rows.length} rows dropped.`);
  } catch { /* telemetry is best-effort */ }
}
export function discardRun(path: TimingPath, run?: TimingRun): void {
  const key = run?.key ?? currentByPath.get(path);
  if (key !== undefined) clearKey(path, key);
}
export function dropMark(path: TimingPath, step: TimingStep, run?: TimingRun): void {
  const key = run?.key ?? currentByPath.get(path);
  if (key === undefined) return;
  const marks = open.get(key);
  if (marks !== undefined) open.set(key, marks.filter((m) => m.step !== step));
  known.get(key)?.delete(step);
}
export function resetTimings(): void {
  runSeq = 0; inFlight = null; open.clear(); known.clear(); currentByPath.clear(); buffer = [];
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
}
/** Linear interpolation between ranks (PERCENTILE.INC). */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const position = (p / 100) * (sorted.length - 1), lower = Math.floor(position), upper = Math.ceil(position);
  return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
const STEP_ORDER = new Map<string, number>(TIMING_STEPS.map((step, i) => [step, i]));
const PATH_ORDER = new Map<string, number>(TIMING_PATHS.map((path, i) => [path, i]));
export function summarize(rows: { path: string; step: string; ms: number }[]): StepSummary[] {
  const groups = new Map<string, { path: string; step: string; ms: number[] }>();
  for (const row of rows) {
    const key = `${row.path}|${row.step}`, group = groups.get(key) ?? { path: row.path, step: row.step, ms: [] };
    group.ms.push(row.ms); groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => ((PATH_ORDER.get(a.path) ?? 99) - (PATH_ORDER.get(b.path) ?? 99)) || ((STEP_ORDER.get(a.step) ?? 99) - (STEP_ORDER.get(b.step) ?? 99)))
    .map((g) => ({ path: g.path, step: g.step, p50: Math.round(percentile(g.ms, 50) as number), p95: Math.round(percentile(g.ms, 95) as number), n: g.ms.length }));
}
export const newRunId = (): string => crypto.randomUUID();
