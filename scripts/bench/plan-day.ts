/** W107: `planDay` phone benchmark. See docs/operations/plan-day-benchmark.md. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { runBench, type BenchOptions, type CaseResult, type SlotCount } from "./plan-day-workload";

const TARGET_MS = 20, ROOT = path.resolve(__dirname, "../..");
type Args = BenchOptions & { mode: "browser" | "node"; throttle: number; chrome: string | null; json: string | null };
type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };
export type Summary = Omit<CaseResult, "times"> & { p50Ms: number; p95Ms: number; maxMs: number; meetsTarget: boolean };
function parseArgs(argv: string[]): Args {
  const val = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const list = (f: string, fb: number[]) => val(f)?.split(",").map(Number) ?? fb;
  const slots = list("--slots", [4, 6]), mode = val("--mode") ?? "browser";
  if (!slots.every((n) => n === 4 || n === 6)) throw new Error("--slots takes 4 and/or 6");
  if (mode !== "browser" && mode !== "node") throw new Error("--mode is browser or node");
  const a: Args = { mode, throttle: Number(val("--throttle") ?? 4), dates: Number(val("--dates") ?? 60),
    warmup: Number(val("--warmup") ?? 5), favored: list("--favored", [0, 20, 100, 300]),
    slots: slots as SlotCount[], chrome: val("--chrome") ?? process.env.CHROME_PATH ?? null, json: val("--json") ?? null };
  if (![a.throttle, a.dates, a.warmup ?? 0, ...a.favored].every((n) => Number.isFinite(n) && n >= 0)
    || a.throttle < 1 || a.dates < 1) throw new Error("--throttle ≥ 1, --dates ≥ 1, --warmup and --favored ≥ 0");
  return a; }
export const percentile = (vs: readonly number[], p: number) => {
  const s = [...vs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]; };
const chromePath = (given: string | null) => {
  const f = [given, "/opt/pw-browsers/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium"].find((p): p is string => !!p && existsSync(p));
  if (!f) throw new Error("no Chromium found: pass --chrome <path> or set CHROME_PATH");
  return f; };
const bundleWorkload = async () => (await (createRequire(require.resolve(path.join("tsx", "package.json")))(
  "esbuild") as Esbuild).build({
  stdin: { contents: 'import { runBench } from "./scripts/bench/plan-day-workload";\nglobalThis.__planDayBench = runBench;',
    resolveDir: ROOT, loader: "ts" }, bundle: true, write: false, format: "iife", platform: "browser", target: "es2022",
  tsconfig: path.join(ROOT, "tsconfig.json"), logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' },
})).outputFiles[0].text;
async function openCdp(url: string) {
  const ws = new WebSocket(url), pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>(); let next = 1;
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string } };
    const w = m.id !== undefined ? pending.get(m.id) : undefined; if (!w) return;
    pending.delete(m.id!); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); });
  ws.addEventListener("close", () => { pending.forEach((w) => w.rej(new Error("DevTools socket closed"))); pending.clear(); });
  await new Promise<void>((res, rej) => { ws.addEventListener("open", () => res(), { once: true });
    ws.addEventListener("error", () => rej(new Error(`DevTools socket failed: ${url}`)), { once: true }); });
  return { close: () => ws.close(), send: <T>(method: string, params: Record<string, unknown> = {}) => new Promise<T>((res, rej) => {
    const id = next++; pending.set(id, { res: res as (v: unknown) => void, rej }); ws.send(JSON.stringify({ id, method, params }));
  }) }; }
async function runInBrowser(a: Args): Promise<{ results: CaseResult[]; browser: string }> {
  const script = await bundleWorkload(), profile = mkdtempSync(path.join(tmpdir(), "plan-day-bench-"));
  const chrome = spawn(chromePath(a.chrome), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--no-sandbox", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] });
  try { const port = await new Promise<number>((res, rej) => {
      let log = ""; const t = setTimeout(() => rej(new Error(`Chromium did not start:\n${log}`)), 20_000);
      chrome.stderr?.on("data", (c: Buffer) => {
        const m = (log += c.toString()).match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
        if (m) { clearTimeout(t); res(Number(m[1])); } });
      chrome.on("exit", (code) => { clearTimeout(t); rej(new Error(`Chromium exited (${code}):\n${log}`)); }); });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as
      { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === "page");
    if (!page) throw new Error("no page target");
    const cdp = await openCdp(page.webSocketDebuggerUrl); const { product } = await cdp.send<{ product: string }>("Browser.getVersion");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: a.throttle });
    const evalJs = async (expression: string) => {
      const o = await cdp.send<{ result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } }>(
        "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (o.exceptionDetails) throw new Error(o.exceptionDetails.exception?.description ?? "page error");
      return o.result.value; };
    await evalJs(script); const opts: BenchOptions = { favored: a.favored, slots: a.slots, dates: a.dates, warmup: a.warmup };
    const results = await evalJs(`globalThis.__planDayBench(${JSON.stringify(opts)})`) as CaseResult[];
    cdp.close(); return { results, browser: product };
  } finally { const exited = new Promise((r) => chrome.once("exit", r));
    chrome.kill(); await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))]);
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } }
export const summarize = (rs: readonly CaseResult[]): Summary[] => rs.map(({ times, ...rest }) => { const p95Ms = percentile(times, 95);
  return { ...rest, p50Ms: percentile(times, 50), p95Ms, maxMs: Math.max(...times), meetsTarget: p95Ms <= TARGET_MS }; });
async function main() { const argv = process.argv.slice(2), at = argv.indexOf("--bundle");
  if (at >= 0) {
    if (!argv[at + 1]) throw new Error("--bundle takes an output path");
    writeFileSync(argv[at + 1], await bundleWorkload()); return void console.log(`wrote ${argv[at + 1]}`); }
  const args = parseArgs(argv); const run = args.mode === "browser" ? await runInBrowser(args)
    : { results: runBench(args), browser: `node ${process.version} (no throttle)` };
  const rows = summarize(run.results), tbl = [
    "| Favored | Slots | Pool | Body KB | Prepare ms | p50 ms | p95 ms | max ms | max sizePlate | p95 ≤ 20 ms |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.favored} | ${r.slots} | ${r.pool} | ${(r.bodyBytes / 1024).toFixed(1)} | ${r.prepareMs.toFixed(1)} | `
      + `${r.p50Ms.toFixed(1)} | ${r.p95Ms.toFixed(1)} | ${r.maxMs.toFixed(1)} | ${r.maxSizePlate} | ${r.meetsTarget ? "yes" : "no"} |`),
  ].join("\n");
  const where = args.mode === "browser" ? `${run.browser}, ${args.throttle}x CPU throttle` : run.browser;
  console.log(`planDay benchmark: ${where}; ${args.dates} dates per case after ${args.warmup} warm-up days\n\n${tbl}`);
  if (args.json) writeFileSync(args.json, `${JSON.stringify({ at: new Date().toISOString(), mode: args.mode,
    throttle: args.throttle, browser: run.browser, dates: args.dates, targetMs: TARGET_MS, rows }, null, 2)}\n`); }
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename))
  main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
