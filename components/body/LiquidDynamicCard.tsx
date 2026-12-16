"use client";

/**
 * Liquid Dynamic Nutrition on `/body` (Lane 4). Props only: `useLiquidBody` reads, this draws.
 *
 * The server target revision is the baseline and stays on screen beside the day's overlay, so the
 * change is always visible and never silent. A held account (a pace hold, under 18, or eligibility
 * that could not be read) sees one neutral line and no numbers, no toggle and no mode. With the
 * overlay off, the numbers it would show are a labelled preview and nothing changes.
 */
import { Button, CardFrame, Chip, Disclosure } from "@/components/ui";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { lastSeen } from "@/lib/health/last-seen";
import type { Macros } from "@/lib/types";
import {
  LIQUID_MODES, type LiquidDynamicResult, type LiquidMode, type LiquidPreferences,
} from "@/lib/nutrition/liquid-dynamic-types";
import type { LoadState } from "@/components/body/useLiquidBody";

export const MODE_LABELS: Record<LiquidMode, string> = {
  gentle: "Gentle", balanced: "Balanced", performance: "Performance",
};

const MUTED = "text-tiny font-normal text-muted";

export type MacroRow = { key: keyof Macros; label: string; unit: string; baseline: number;
  shown: number; delta: number; fill: string; width: number };

const ROWS: { key: keyof Macros; label: string; unit: string; fill: string }[] = [
  { key: "kcal", label: "Calories", unit: "kcal", fill: "bg-gauge-calories" },
  { key: "protein", label: "Protein", unit: "g", fill: "bg-gauge-protein" },
  { key: "carbs", label: "Carbs", unit: "g", fill: "bg-gauge-carbs" },
  { key: "fat", label: "Fat", unit: "g", fill: "bg-gauge-fat" },
];

/** Baseline beside the day's figure, each bar scaled to the larger of the two. */
export function macroRows(baseline: Macros, shown: Macros): MacroRow[] {
  return ROWS.map((row) => {
    const top = Math.max(baseline[row.key], shown[row.key], 1);
    return { ...row, baseline: baseline[row.key], shown: shown[row.key],
      delta: shown[row.key] - baseline[row.key], width: Math.round((shown[row.key] / top) * 100) };
  });
}

export function formatDelta(delta: number, unit: string): string {
  if (delta === 0) return "no change";
  return `${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString("en-US")} ${unit}`;
}

function MacroTable({ rows, label }: { rows: MacroRow[]; label: string }) {
  return (
    <CardFrame as="div" size="sm" aria-label={label}>
      {rows.map((row) => (
        <div key={row.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-caption font-semibold text-charcoal">{row.label}</span>
            <span className="numeral text-caption text-charcoal">
              {row.shown.toLocaleString("en-US")} {row.unit}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-charcoal/6" aria-hidden="true">
            <div className={`h-full rounded-full ${row.fill}`} style={{ width: `${row.width}%` }} />
          </div>
          <p className={`m-0 ${MUTED}`}>
            Plan {row.baseline.toLocaleString("en-US")} {row.unit} · {formatDelta(row.delta, row.unit)}
          </p>
        </div>
      ))}
    </CardFrame>
  );
}

const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];

function WeekStrip({ week, rebalance }: { week: LiquidDynamicResult["week"]; rebalance: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-7 gap-1" role="img" aria-label="Last seven days, eaten against plan">
        {week.days.map((day) => {
          const logged = day.intakeKcal !== null && day.targetKcal !== null && day.targetKcal > 0;
          const pct = logged ? Math.min(120, Math.round(((day.intakeKcal as number) / (day.targetKcal as number)) * 100)) : 0;
          return (
            <div key={day.date} className="flex flex-col items-center gap-1">
              <div className="flex h-10 w-full items-end overflow-hidden rounded-md bg-charcoal/6">
                {logged && <div className="w-full rounded-md bg-gauge-calories" style={{ height: `${Math.round(pct / 1.2)}%` }} />}
              </div>
              <span className={MUTED}>{WEEKDAY[new Date(`${day.date}T12:00:00`).getDay()]}</span>
            </div>
          );
        })}
      </div>
      <p className={`m-0 ${MUTED}`}>
        {week.loggedDays} of {week.days.length} days logged
        {rebalance && week.rollKcal !== 0 ? ` · weekly balance ${formatDelta(week.rollKcal, "kcal")} today` : ""}
      </p>
    </div>
  );
}

function WhyAdjusted({ result }: { result: LiquidDynamicResult }) {
  return (
    <Disclosure title="Why today adjusted" variant="row">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {result.drivers.length === 0 && <li className={MUTED}>Nothing moved today&apos;s numbers.</li>}
        {result.drivers.map((driver) => (
          <li key={`${driver.kind}-${driver.label}`} className="flex flex-col gap-0.5">
            <span className="text-caption font-semibold text-charcoal">
              {driver.label}{driver.deltaKcal !== 0 ? ` · ${formatDelta(driver.deltaKcal, "kcal")}` : ""}
            </span>
            <span className={MUTED}>{driver.detail}</span>
          </li>
        ))}
        {result.band && (
          <li className={MUTED}>
            Likely range today: {result.band.low.toLocaleString("en-US")}–{result.band.high.toLocaleString("en-US")} kcal
          </li>
        )}
      </ul>
    </Disclosure>
  );
}

function ModeChips({ preferences, saving, onChange }: { preferences: LiquidPreferences; saving: boolean;
  onChange: (next: LiquidPreferences) => void }) {
  return (
    <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Adjustment mode">
      {LIQUID_MODES.map((mode) => (
        <Chip key={mode} selected={preferences.mode === mode} disabled={saving}
          onClick={() => onChange({ ...preferences, mode })}>{MODE_LABELS[mode]}</Chip>
      ))}
    </div>
  );
}

export type LiquidDynamicCardProps = {
  result: LiquidDynamicResult | null; status: LoadState; offline: boolean; fetchedAt: string | null;
  preferences: LiquidPreferences | null; saving: boolean;
  onChange: (next: LiquidPreferences) => void; onRetry: () => void;
};

function Body({ result, preferences, saving, onChange }: Omit<LiquidDynamicCardProps, "status" | "offline"
  | "fetchedAt" | "onRetry"> & { result: LiquidDynamicResult }) {
  if (result.status === "held" || result.status === "needs_profile" || result.baseline === null) {
    return <p className="m-0 text-caption text-graphite">{result.summary}</p>;
  }
  const shown = result.status === "active" ? result.dynamic : result.preview?.dynamic ?? null;
  const enabled = preferences?.enabled ?? result.status === "active";
  return (
    <>
      <p className="m-0 text-caption text-graphite">{result.summary}</p>
      {shown && <MacroTable rows={macroRows(result.baseline, shown)}
        label={result.status === "active" ? "Today's targets" : "Preview of today's targets"} />}
      {preferences && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={enabled ? "secondary" : "primary"} role="switch" aria-checked={enabled}
            disabled={saving} onClick={() => onChange({ ...preferences, enabled: !enabled })}>
            {enabled ? "Turn off daily adjustments" : "Turn on daily adjustments"}
          </Button>
        </div>
      )}
      {preferences && enabled && <ModeChips preferences={preferences} saving={saving} onChange={onChange} />}
      {result.week.days.length > 0 && <WeekStrip week={result.week} rebalance={preferences?.weeklyRebalance ?? true} />}
      {result.status === "active" && <WhyAdjusted result={result} />}
    </>
  );
}

export default function LiquidDynamicCard(props: LiquidDynamicCardProps) {
  const { result, status, offline, fetchedAt, onRetry } = props;
  const showResult = status !== "error" && result !== null;
  const pill = showResult && result.status === "active" ? <Tag tone="olive">{MODE_LABELS[result.mode]}</Tag>
    : showResult && result.status === "off" ? <Tag>Preview</Tag> : null;
  return (
    <CardFrame as="section" className="jados-liquid" size="md" title="Liquid Dynamic Nutrition" aside={pill}
      meta={showResult && offline && fetchedAt ? `Offline — from ${lastSeen(fetchedAt)}` : undefined}>
      {!showResult && status === "loading" && (
        <p role="status" className={`m-0 ${MUTED}`}>Reading today&apos;s activity…</p>
      )}
      {status === "error" && (
        <Notice tone="error" title="Couldn't load today's adjustment" action={{ label: "Try again", onClick: onRetry }} />
      )}
      {showResult && <Body {...props} result={result} />}
    </CardFrame>
  );
}
