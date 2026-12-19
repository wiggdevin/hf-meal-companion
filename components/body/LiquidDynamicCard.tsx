"use client";
import { Button, CardFrame, Chip, Disclosure } from "@/components/ui";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { lastSeen } from "@/lib/health/last-seen";
import type { Macros } from "@/lib/types";
import { LIQUID_MODES, type LiquidDynamicResult, type LiquidMode, type LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";
import type { LoadState } from "@/components/body/useLiquidBody";

const MODE_LABELS: Record<LiquidMode, string> = { gentle: "Gentle", balanced: "Balanced", performance: "Performance" };
const MUTED = "text-tiny font-normal text-muted", WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];
const ROWS: { key: keyof Macros; label: string; unit: string; fill: string }[] = [
  { key: "kcal", label: "Calories", unit: "kcal", fill: "bg-gauge-calories" },
  { key: "protein", label: "Protein", unit: "g", fill: "bg-gauge-protein" },
  { key: "carbs", label: "Carbs", unit: "g", fill: "bg-gauge-carbs" },
  { key: "fat", label: "Fat", unit: "g", fill: "bg-gauge-fat" },
];
export const macroRows = (base: Macros, shown: Macros) => ROWS.map((r) => ({
  ...r, baseline: base[r.key], shown: shown[r.key], delta: shown[r.key] - base[r.key],
  width: Math.round((shown[r.key] / Math.max(base[r.key], shown[r.key], 1)) * 100),
}));
export const formatDelta = (d: number, u: string) => (d === 0 ? "no change" : `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString("en-US")} ${u}`);

export type LiquidDynamicCardProps = {
  result: LiquidDynamicResult | null; status: LoadState; offline: boolean; fetchedAt: string | null;
  preferences: LiquidPreferences | null; saving: boolean; onChange: (next: LiquidPreferences) => void; onRetry: () => void;
};

export default function LiquidDynamicCard({ result, status, offline, fetchedAt, preferences, saving, onChange, onRetry }: LiquidDynamicCardProps) {
  const show = status !== "error" && result !== null;
  const pill = show && result.status === "active" ? <Tag tone="olive">{MODE_LABELS[result.mode]}</Tag>
    : show && result.status === "off" ? <Tag>Preview</Tag> : null;
  const shown = show ? (result.status === "active" ? result.dynamic : result.preview?.dynamic ?? null) : null;
  const enabled = show && (preferences?.enabled ?? result.status === "active");
  const simple = show && (result.status === "held" || result.status === "needs_profile" || result.baseline === null);

  return <CardFrame as="section" className="jados-liquid" size="md" title="Liquid Dynamic Nutrition" aside={pill}
    meta={show && offline && fetchedAt ? `Offline — from ${lastSeen(fetchedAt)}` : undefined}>
    {!show && status === "loading" && <p role="status" className={`m-0 ${MUTED}`}>Reading today&apos;s activity…</p>}
    {status === "error" && <Notice tone="error" title="Couldn't load today's adjustment" action={{ label: "Try again", onClick: onRetry }} />}
    {show && <p className="m-0 text-caption text-graphite">{result.summary}</p>}
    {show && !simple && <>
      {shown && <CardFrame as="div" size="sm" aria-label={result.status === "active" ? "Today's targets" : "Preview of today's targets"}>
        {macroRows(result.baseline!, shown).map((r) => <div key={r.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-caption font-semibold text-charcoal">{r.label}</span>
            <span className="numeral text-caption text-charcoal">{r.shown.toLocaleString("en-US")} {r.unit}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-charcoal/6" aria-hidden="true">
            <div className={`h-full rounded-full ${r.fill}`} style={{ width: `${r.width}%` }} /></div>
          <p className={`m-0 ${MUTED}`}>Plan {r.baseline.toLocaleString("en-US")} {r.unit} · {formatDelta(r.delta, r.unit)}</p>
        </div>)}
      </CardFrame>}
      {preferences && <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={enabled ? "secondary" : "primary"} role="switch" aria-checked={enabled} disabled={saving}
          onClick={() => onChange({ ...preferences, enabled: !enabled })}>
          {enabled ? "Turn off daily adjustments" : "Turn on daily adjustments"}</Button>
      </div>}
      {preferences && enabled && <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Adjustment mode">
        {LIQUID_MODES.map((m) => <Chip key={m} selected={preferences.mode === m} disabled={saving}
          onClick={() => onChange({ ...preferences, mode: m })}>{MODE_LABELS[m]}</Chip>)}
      </div>}
      {result.week.days.length > 0 && <div className="flex flex-col gap-2">
        <div className="grid grid-cols-7 gap-1" role="img" aria-label="Last seven days, eaten against plan">
          {result.week.days.map((d) => {
            const ok = d.intakeKcal !== null && d.targetKcal !== null && d.targetKcal > 0;
            const pct = ok ? Math.min(120, Math.round((d.intakeKcal! / d.targetKcal!) * 100)) : 0;
            return <div key={d.date} className="flex flex-col items-center gap-1">
              <div className="flex h-10 w-full items-end overflow-hidden rounded-md bg-charcoal/6">
                {ok && <div className="w-full rounded-md bg-gauge-calories" style={{ height: `${Math.round(pct / 1.2)}%` }} />}
              </div>
              <span className={MUTED}>{WEEKDAY[new Date(`${d.date}T12:00:00`).getDay()]}</span>
            </div>;
          })}
        </div>
        <p className={`m-0 ${MUTED}`}>
          {result.week.loggedDays} of {result.week.days.length} days logged
          {(preferences?.weeklyRebalance ?? true) && result.week.rollKcal !== 0
            ? ` · weekly balance ${formatDelta(result.week.rollKcal, "kcal")} today` : ""}</p>
      </div>}
      {result.status === "active" && <Disclosure title="Why today adjusted" variant="row">
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {!result.drivers.length && <li className={MUTED}>Nothing moved today&apos;s numbers.</li>}
          {result.drivers.map((d) => <li key={`${d.kind}-${d.label}`} className="flex flex-col gap-0.5">
            <span className="text-caption font-semibold text-charcoal">{d.label}{d.deltaKcal !== 0 ? ` · ${formatDelta(d.deltaKcal, "kcal")}` : ""}</span>
            <span className={MUTED}>{d.detail}</span>
          </li>)}
          {result.band && <li className={MUTED}>
            Likely range today: {result.band.low.toLocaleString("en-US")}–{result.band.high.toLocaleString("en-US")} kcal</li>}
        </ul>
      </Disclosure>}
    </>}
  </CardFrame>;
}
