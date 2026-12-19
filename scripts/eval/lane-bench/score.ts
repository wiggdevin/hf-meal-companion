import { showCardArgsSchema } from "@/lib/coach/blocks/show-card";
import { asArr, asObj, mdTable, percentileRank } from "../_shared";

export type Expect =
  | { coach: { tools?: string[]; parts?: string[]; noTools?: string[]; finalAction?: boolean } }
  | { number: number; tolerance?: number } | { boolean: boolean } | { word: string }
  | { chart: "kcal_week" | "macros_today" | "weight_trend"; points: [string, number][]; unit: string; label: string[] }
  | { replies: { allowed: string[]; include: string[] } }
  | { labels: (string | string[])[]; items?: number; qty?: (number | undefined)[]; grams?: (number | undefined)[] };
export type Attempt = {
  lane: string; model: string; caseId: string; latencyMs: number; schemaValid: boolean; correct: boolean;
  inputTokens: number | null; outputTokens: number | null; costUsd: number | null; errorCode?: string;
};
export type LaneRow = {
  lane: string; model: string; n: number; p50Ms: number; p95Ms: number; schemaValidRate: number;
  accuracy: number; costUsd: number; costPerCallUsd: number; unknownCost: number;
};

export const percentile = (values: readonly number[], p: number): number => percentileRank(values, p / 100) ?? 0;

const NUMBER_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const RISE = new Set(["rose", "rising", "climbed", "climbing", "increased", "increasing", "jumped", "grew", "growing", "up"]);
const FALL = new Set(["fell", "falling", "dropped", "dropping", "decreased", "decreasing", "declined", "declining", "down"]);
const BAD_QUAL = ["burned", "burnt", "expended", "spent"];
const words = (s: unknown): string[] => String(s ?? "").toLowerCase().match(/[a-z]+/g) ?? [];
const wordEq = (t: string, w: string) => { const lw = w.toLowerCase(); return t === lw || t === `${lw}s` || `${t}s` === lw; };
const nums = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

type ChartExpect = Extract<Expect, { chart: unknown }>;
function chartAttrsOk(expect: ChartExpect, caption: string): boolean {
  const low = caption.toLowerCase();
  const labelEv = expect.points.flatMap(([x], i) => {
    const n = x.toLowerCase(), out: { kind: "l"; i: number; idx: number }[] = [];
    if (n) for (let p = low.indexOf(n); p !== -1; p = low.indexOf(n, p + 1)) out.push({ kind: "l", i, idx: p });
    return out;
  });
  const found = [...caption.matchAll(NUMBER_RE)].map((m) => ({ value: Number(m[0].replace(/,/g, "")), idx: m.index ?? 0 }));
  const isY = (v: number) => expect.points.some(([, y]) => y === v);
  if (found.some(({ value }) => !isY(value) && !expect.points.some(([x]) => nums(x).includes(value)))) return false;
  if (!labelEv.length) return true;
  const valEv = found.filter(({ value }) => isY(value)).map((n) => ({ kind: "n" as const, value: n.value, idx: n.idx }));
  const pendingL: number[] = [], pendingN: number[] = [];
  for (const ev of [...labelEv, ...valEv].sort((a, b) => a.idx - b.idx)) {
    if (ev.kind === "l") {
      const v = pendingN.shift();
      if (v !== undefined && expect.points[ev.i][1] !== v) return false;
      if (v === undefined) pendingL.push(ev.i);
    } else {
      const target = pendingL.shift();
      if (target !== undefined) { if (expect.points[target][1] !== ev.value) return false; } else pendingN.push(ev.value);
    }
  }
  return true;
}

function chartDirOk(expect: ChartExpect, caption: string): boolean {
  const pt = (l: string) => expect.points.find(([x]) => x.toLowerCase() === l.toLowerCase());
  for (const [, verb, fromL, toL] of caption.toLowerCase().matchAll(/\b([a-z]+)\s+from\s+([a-z0-9]+)\s+to\s+([a-z0-9]+)/g)) {
    const up = RISE.has(verb), dn = FALL.has(verb);
    if (!up && !dn) continue;
    const from = pt(fromL), to = pt(toL);
    if (from && to && ((up && !(to[1] > from[1])) || (dn && !(to[1] < from[1])))) return false;
  }
  return true;
}

export function isCorrect(expect: Expect, answer: unknown): boolean {
  const rec = asObj(answer), value = rec.value;
  if ("coach" in expect) {
    const c = expect.coach, calls = rec.kind === "tool" ? asArr(rec.calls).map(asObj) : [];
    const names = calls.map((x) => x.name);
    if (c.noTools?.some((t) => names.includes(t))) return false;
    const okAct = rec.kind === "final" && Array.isArray(rec.actions) && rec.actions.length > 0;
    if (!(c.tools ? names.some((n) => c.tools!.includes(n as string)) : true) && !(c.finalAction && okAct)) return false;
    if (!c.parts) return true;
    const parsed = showCardArgsSchema.safeParse(calls.find((x) => x.name === "show_card")?.args);
    return parsed.success && c.parts.every((p) => parsed.data.parts.some((q) => (q.part as string) === p));
  }
  if ("number" in expect) {
    const text = typeof value === "number" ? String(value)
      : typeof value === "string" ? value.trim().replace(/(\d),(?=\d{3}\b)/g, "$1") : "";
    return /^-?\d+(?:\.\d+)?$/.test(text) && Math.abs(Number(text) - expect.number) <= (expect.tolerance ?? 0.5);
  }
  if ("boolean" in expect) {
    const f = typeof value === "boolean" ? value
      : typeof value === "string" ? { true: true, false: false }[value.trim().toLowerCase()] : undefined;
    return f === expect.boolean;
  }
  if ("word" in expect) return typeof value === "string" && value.trim().toLowerCase() === expect.word.toLowerCase();
  if ("chart" in expect) {
    const series = asArr(rec.series), points = asArr(asObj(series[0]).points);
    const labelW = words(asObj(series[0]).label), caption = String(rec.caption ?? ""), capW = words(caption);
    return rec.chart === expect.chart && series.length === 1
      && String(rec.unit ?? "").trim().toLowerCase() === expect.unit.toLowerCase()
      && expect.label.some((w) => labelW.some((t) => wordEq(t, w)))
      && !BAD_QUAL.some((b) => labelW.includes(b) || capW.includes(b))
      && chartAttrsOk(expect, caption) && chartDirOk(expect, caption) && points.length === expect.points.length
      && expect.points.every(([x, y], i) => {
        const p = asObj(points[i]);
        return String(p.x).trim().toLowerCase() === x.toLowerCase() && typeof p.y === "number" && Math.abs(p.y - y) < 1e-9;
      });
  }
  if ("replies" in expect) {
    const norm = (v: unknown) => String(v).trim().toLowerCase();
    const allowed = new Set(expect.replies.allowed.map(norm)), given = asArr(rec.options).map(norm);
    return given.every((o) => allowed.has(o)) && expect.replies.include.every((w) => given.includes(norm(w)));
  }
  const items = asArr(rec.items), tokens = items.map((it) => words(asObj(it).label)), used = new Set<number>();
  const named = expect.labels.every((want, wi) => {
    const alts = Array.isArray(want) ? want : [want];
    const i = tokens.findIndex((ts, idx) => !used.has(idx) && alts.some((w) => ts.some((t) => wordEq(t, w))));
    if (i === -1) return false;
    used.add(i);
    const qty = expect.qty?.[wi], grams = expect.grams?.[wi], item = asObj(items[i]);
    if (qty !== undefined && item.qty !== qty) return false;
    return grams === undefined || (typeof item.grams === "number" && Math.abs(item.grams - grams) <= Math.max(10, grams * 0.25));
  });
  return named && (expect.items === undefined || items.length === expect.items);
}

export function summarise(attempts: readonly Attempt[]): LaneRow[] {
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const k = `${a.lane}\0${a.model}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return [...groups.values()].map((rows) => {
    const n = rows.length, known = rows.filter((r) => r.costUsd !== null);
    const costUsd = known.reduce((s, r) => s + (r.costUsd ?? 0), 0), lats = rows.map((r) => r.latencyMs);
    return { lane: rows[0].lane, model: rows[0].model, n, p50Ms: percentile(lats, 50), p95Ms: percentile(lats, 95),
      schemaValidRate: rows.filter((r) => r.schemaValid).length / n, accuracy: rows.filter((r) => r.correct).length / n,
      costUsd, costPerCallUsd: known.length ? costUsd / known.length : 0, unknownCost: n - known.length };
  });
}

export const beatsIncumbent = (
  c: LaneRow, inc: LaneRow, g: { budgetMs: number | null; p95MustNotRise: boolean },
): boolean => c.accuracy !== 0 && c.schemaValidRate >= inc.schemaValidRate
  && (g.budgetMs === null || c.p95Ms <= g.budgetMs) && (!g.p95MustNotRise || c.p95Ms <= inc.p95Ms)
  && ((c.accuracy >= inc.accuracy && c.p95Ms < inc.p95Ms) || c.accuracy >= inc.accuracy + 0.05);

export function markdownReport(rows: readonly LaneRow[], meta: { date: string; runs: number }): string {
  const pct = (v: number) => `${Math.round(v * 100)} %`, usd = (v: number) => `$${v.toFixed(5)}`;
  return [`# Lane bench — ${meta.date}`, "",
    `Phase 13 §3.2. ${meta.runs} run(s) per fixture. Synthetic D0/D1 fixtures only (scripts/eval/lane-bench/fixtures.json). `
      + "Latency is single-call wall clock under each lane deadline (not §7 end-to-end). Cost counts completed attempts.", "",
    ...mdTable(["Lane", "Model", "n", "p50 ms", "p95 ms", "Schema-valid", "Accuracy", "Cost", "Cost / call", "Usage unknown"],
      ["---", "---", "---:", "---:", "---:", "---:", "---:", "---:", "---:", "---:"],
      rows.map((r) => [r.lane, r.model, String(r.n), String(r.p50Ms), String(r.p95Ms), pct(r.schemaValidRate),
        pct(r.accuracy), usd(r.costUsd), usd(r.costPerCallUsd), String(r.unknownCost)])), ""].join("\n");
}
