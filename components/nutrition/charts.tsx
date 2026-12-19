"use client";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import { GRAM_MACROS, MACRO_SPEC, energySplit, formatMacro, spokenMacro, type MacroKey, type MacroValues } from "@/components/nutrition/spec";

const ratio = (v: number | null, t: number | null | undefined) => (v === null || !t ? 0 : Math.max(0, Math.min(1, v / t)));
const fig = (k: MacroKey, v: number | null) => (v === null ? "—" : `${formatMacro(v)}${k === "kcal" ? "" : "g"}`);

export function MacroDonut({ values, target, size = 64, thickness = 7, center }: {
  values: MacroValues; target?: number | null; size?: number; thickness?: number; center?: ReactNode;
}) {
  const move = useReducedMotion() ? INSTANT : SPRINGS.smooth, r = (size - thickness) / 2, c = 2 * Math.PI * r;
  const split = target === undefined ? energySplit(values) : null, gap = split ? Math.min(3, c * 0.012) : 0;
  let start = 0;
  const arcs = target !== undefined ? [{ key: "kcal" as MacroKey, length: ratio(values.kcal, target) * c, offset: 0 }]
    : GRAM_MACROS.map((key) => { const len = Math.max(0, (split?.[key] ?? 0) * c - gap); const a = { key: key as MacroKey, length: len, offset: start }; start += (split?.[key] ?? 0) * c; return a; });
  return <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} className="stroke-current text-charcoal/8" />
      {arcs.map((a) => <motion.circle key={a.key} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness}
        strokeLinecap={split ? "butt" : "round"} className={`${MACRO_SPEC[a.key].fill} stroke-current`}
        initial={false} animate={{ strokeDasharray: `${a.length} ${c}`, strokeDashoffset: -a.offset }} transition={move} />)}
    </svg>
    <span className="absolute inset-0 grid place-items-center text-center leading-none">
      {center ?? <span className="flex flex-col items-center gap-0.5">
        <span className="kcal text-body-md font-semibold tabular-nums">{values.kcal === null ? "—" : formatMacro(values.kcal)}</span>
        <span className="text-overline uppercase tracking-[0.08em] text-muted">kcal</span>
      </span>}
    </span>
  </span>;
}

export function MacroMeter({ macro, amount }: { macro: MacroKey; amount: number }) {
  const move = useReducedMotion() ? INSTANT : SPRINGS.smooth;
  return <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-full bg-charcoal/8">
    <motion.span className={`block h-full rounded-full bg-current ${MACRO_SPEC[macro].fill}`} initial={false}
      animate={{ width: `${Math.max(0, Math.min(1, amount)) * 100}%` }} transition={move} />
  </span>;
}

export function MacroBars({ values, targets, orientation = "horizontal", only = GRAM_MACROS, height = 56 }: {
  values: MacroValues; targets?: Partial<Record<MacroKey, number | null>> | null;
  orientation?: "horizontal" | "vertical"; only?: readonly MacroKey[]; height?: number;
}) {
  const move = useReducedMotion() ? INSTANT : SPRINGS.smooth, split = energySplit(values), vert = orientation === "vertical";
  const amount = (k: MacroKey) => (targets ? ratio(values[k], targets[k]) : k === "kcal" ? 1 : split?.[k as Exclude<MacroKey, "kcal">] ?? 0);
  return <span className={vert ? "flex items-end gap-3" : "grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1.5"}>
    {only.map((k) => {
      const lbl = <span aria-hidden="true" className="text-overline tracking-[0.08em] text-muted">{MACRO_SPEC[k].abbr}</span>;
      const val = <span aria-hidden="true" className={`text-tiny font-semibold tabular-nums ${MACRO_SPEC[k].ink}`}>{fig(k, values[k])}</span>;
      return vert ? <span key={k} className="flex flex-col items-center gap-1">
        <span className="sr-only">{spokenMacro(k, values[k])}</span>{val}
        <span aria-hidden="true" className="flex w-3 items-end overflow-hidden rounded-full bg-charcoal/8" style={{ height }}>
          <motion.span className={`block w-full rounded-full bg-current ${MACRO_SPEC[k].fill}`} initial={false}
            animate={{ height: `${amount(k) * 100}%` }} transition={move} /></span>{lbl}
      </span> : <span key={k} className="contents">
        <span className="sr-only">{spokenMacro(k, values[k])}</span>{lbl}<MacroMeter macro={k} amount={amount(k)} />{val}
      </span>;
    })}
  </span>;
}

export function MacroGauge({ macro, value, target, size = 64 }: { macro: MacroKey; value: number | null; target: number | null; size?: number }) {
  const move = useReducedMotion() ? INSTANT : SPRINGS.smooth, t = Math.max(5, size / 10), r = (size - t) / 2;
  const half = Math.PI * r, h = size / 2 + t / 2, d = `M ${t / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - t / 2} ${size / 2}`;
  return <span className="inline-flex flex-col items-center">
    <span className="sr-only">{spokenMacro(macro, value)}{target ? ` of ${formatMacro(target)}` : ""}</span>
    <span aria-hidden="true" className="relative" style={{ width: size, height: h }}>
      <svg width={size} height={h} viewBox={`0 0 ${size} ${h}`}>
        <path d={d} fill="none" strokeWidth={t} strokeLinecap="round" className="stroke-current text-charcoal/8" />
        <motion.path d={d} fill="none" strokeWidth={t} strokeLinecap="round" className={`${MACRO_SPEC[macro].fill} stroke-current`}
          initial={false} animate={{ strokeDasharray: `${ratio(value, target) * half} ${half}` }} transition={move} />
      </svg>
      <span className={`absolute inset-x-0 bottom-0 text-center text-tiny font-semibold leading-none tabular-nums ${MACRO_SPEC[macro].ink}`}>
        {value === null ? "—" : formatMacro(value)}</span>
    </span>
    <span aria-hidden="true" className="mt-1 text-overline tracking-[0.08em] text-muted">{MACRO_SPEC[macro].abbr}</span>
  </span>;
}

export function MacroSplit({ values, className = "" }: { values: MacroValues; className?: string }) {
  const split = energySplit(values);
  return <span aria-hidden="true" className={`flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full ${className}`.trim()}>
    {GRAM_MACROS.map((k) => <span key={k} className={`block h-full rounded-full bg-current ${MACRO_SPEC[k].fill}`}
      style={{ flexGrow: split?.[k] ?? 1, flexBasis: 0 }} />)}
  </span>;
}

export function TargetMeter({ macro, add, base = 0, target }: { macro: MacroKey; add: number | null; base?: number | null; target: number | null }) {
  const move = useReducedMotion() ? INSTANT : SPRINGS.smooth, b = ratio(base ?? 0, target);
  const a = Math.max(0, Math.min(1 - b, ratio(add, target)));
  return <span aria-hidden="true" className="relative block h-1.5 w-full overflow-hidden rounded-full bg-charcoal/8">
    <motion.span className={`absolute inset-y-0 left-0 rounded-full bg-current opacity-40 ${MACRO_SPEC[macro].fill}`}
      initial={false} animate={{ width: `${b * 100}%` }} transition={move} />
    <motion.span className={`absolute inset-y-0 rounded-full bg-current ${MACRO_SPEC[macro].fill}`}
      initial={false} animate={{ left: `${b * 100}%`, width: `${a * 100}%` }} transition={move} />
  </span>;
}
