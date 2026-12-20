"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { FADES, INSTANT, SPRINGS, SWAP } from "@/lib/design/motion";
import { MacroMeter, TargetMeter } from "@/components/nutrition/charts";
import { GRAM_MACROS, MACRO_SPEC, energySplit, formatMacro, type MacroKey, type MacroValues } from "@/components/nutrition/spec";
import { dayEaten } from "@/lib/recipes-hub/day-after";
import { onAccountReady } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { TARGETS_CHANGED_EVENT } from "@/lib/sync/outbox";
import { todayIso } from "@/lib/settings/date";

function useDay(date: string) {
  const [day, setDay] = useState<ReturnType<typeof dayEaten> | null>(null);
  useEffect(() => {
    const read = () => { try { setDay(dayEaten(date)); } catch { setDay(null); } };
    read(); const ready = onAccountReady(read);
    window.addEventListener(SYNCED_EVENT, read); window.addEventListener(TARGETS_CHANGED_EVENT, read);
    return () => { ready(); window.removeEventListener(SYNCED_EVENT, read); window.removeEventListener(TARGETS_CHANGED_EVENT, read); };
  }, [date]);
  return day;
}

export default function RecipeNutrition({ serving, estimated = {}, date, badges }: {
  serving: MacroValues; estimated?: Partial<Record<MacroKey, boolean>>; badges?: ReactNode; date?: string;
}) {
  const reduce = useReducedMotion(), panel = useId(), lens = useId(), [mode, setMode] = useState<"serving" | "day">("serving");
  const loaded = useDay(date ?? todayIso()), eaten = loaded?.eaten ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const targets = loaded?.targets ?? null, split = energySplit(serving), shown = mode === "day" && targets ? "day" : "serving";
  const dayKcal = serving.kcal === null ? null : eaten.kcal + serving.kcal;
  const head = shown === "day"
    ? <span className="whitespace-nowrap text-tiny tabular-nums">
      <span className="sr-only">{dayKcal === null ? "Calories unknown"
        : `${formatMacro(dayKcal)} of ${formatMacro(targets!.kcal)} calories today after this serving`}</span>
      <span aria-hidden="true"><span className="kcal text-caption font-semibold">{dayKcal === null ? "—" : formatMacro(dayKcal)}</span>
        <span className="text-muted"> of {formatMacro(targets!.kcal)} kcal</span></span></span>
    : badges ?? <span className="eyebrow whitespace-nowrap text-muted">{targets ? "Nutrition" : "Share of calories"}</span>;

  return <section aria-label="Nutrition" className="flex flex-col gap-2.5 rounded-2xl bg-fog p-3">
    <div data-nutrition-head="" className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">{head}</span>
      {targets && <div role="tablist" aria-label="Nutrition view" className="ml-auto flex h-7 shrink-0 items-center rounded-full bg-charcoal/6 p-0.5">
        {(["serving", "day"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={mode === v}
          aria-controls={panel} onClick={() => setMode(v)}
          className={`relative h-6 whitespace-nowrap rounded-full px-2.5 text-tiny font-medium before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-[''] ${mode === v ? "text-on-primary" : "text-graphite"}`}>
          {mode === v && <motion.span layoutId={lens} className="absolute inset-0 rounded-full bg-primary" transition={reduce ? INSTANT : SPRINGS.snappy} />}
          <span className="relative">{v === "serving" ? "Per serving" : "Your day"}</span>
        </button>)}
      </div>}
    </div>
    <AnimatePresence mode="wait" initial={false}>
      <motion.ul key={shown} id={panel} role="tabpanel" initial={SWAP.hidden} animate={SWAP.shown} exit={SWAP.hidden}
        transition={reduce ? INSTANT : FADES.quick} className="m-0 grid list-none grid-cols-3 gap-3 p-0">
        {GRAM_MACROS.map((key) => {
          const spec = MACRO_SPEC[key], add = serving[key], target = targets?.[key] ?? null, est = estimated[key] ? ", estimated" : "";
          let figure: number | null = add, note = "", spoken = "", bar: ReactNode;
          if (shown === "day") {
            figure = add === null ? null : eaten[key] + add;
            const over = figure !== null && target !== null && figure > target;
            note = target === null || figure === null ? "" : over ? `${formatMacro(figure - target)}g over` : `${formatMacro(target - figure)}g left`;
            spoken = `${spec.label}: ${figure === null ? "unknown" : `${formatMacro(figure)} g`} after this serving${
              target === null ? "" : ` of ${formatMacro(target)} g${over ? ", over target" : ""}`}`;
            bar = <TargetMeter macro={key} base={eaten[key]} add={add} target={target} />;
          } else if (add === null) {
            note = "unknown"; spoken = `${spec.label} unknown`; bar = <MacroMeter macro={key} amount={0} />;
          } else if (!targets) {
            const share = split?.[key] ?? null, pct = share === null ? null : Math.round(share * 100);
            note = pct === null ? "" : `${pct}% of kcal`;
            spoken = `${spec.label}: ${formatMacro(add)} grams${est}${pct === null ? "" : `, ${pct}% of calories`}`;
            bar = <MacroMeter macro={key} amount={share ?? 0} />;
          } else {
            const pct = !target ? null : Math.round((add / target) * 100);
            note = pct === null ? "" : `${pct}% of day`;
            spoken = `${spec.label}: ${formatMacro(add)} grams${est}${pct === null ? "" : `, ${pct}% of your day`}`;
            bar = <TargetMeter macro={key} add={add} target={target} />;
          }
          return <li key={key} data-macro={key} className="flex min-w-0 flex-col gap-1">
            <span className="sr-only">{spoken}</span>
            <span aria-hidden="true" className="flex items-baseline gap-1 whitespace-nowrap tabular-nums">
              <span className={`text-caption font-semibold ${figure === null ? "text-muted" : spec.ink}`}>
                {figure === null ? "—" : `${formatMacro(figure)}g`}</span>
              <span className="text-overline tracking-[0.08em] text-muted">{spec.abbr}</span>
            </span>{bar}
            <span aria-hidden="true" className="truncate text-tiny text-muted tabular-nums">{note}</span>
          </li>;
        })}
      </motion.ul>
    </AnimatePresence>
  </section>;
}

export function ServingKcal({ kcal }: { kcal: number | null }) {
  if (kcal === null) return null;
  return <span className="flex shrink-0 flex-col items-end leading-none">
    <span className="sr-only">{formatMacro(kcal)} calories per serving</span>
    <span aria-hidden="true" className="kcal font-display text-heading font-medium tabular-nums">{formatMacro(kcal)}</span>
    <span aria-hidden="true" className="mt-1 text-overline uppercase tracking-[0.1em] text-muted">kcal</span>
  </span>;
}
