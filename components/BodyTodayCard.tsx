"use client";

import type { TdeeLine } from "@/components/TdeeLines";
import KcalText from "@/components/ui/KcalText";
import { sourceLabel } from "@/lib/health/today-card";
import { lastSeen } from "@/components/BodyDashboard";
import type { DailyHealthRow } from "@/lib/health/contract";
import { formatWeight, type WeightUnit } from "@/lib/health/units";

export type TodayCardRow = { key: string; label: string; value: string; source: string; asOf: string | null; meta: string | null };
const LABEL = "text-tiny font-normal text-muted", int = (n: number) => Math.round(n).toLocaleString("en-US");
const provenanceOf = (day: DailyHealthRow | null): DailyHealthRow["provenance"] => day?.provenance ?? {};
export const tdeeLineText = (line: TdeeLine) => `${line.label} · ${line.value}`;
export const sleepText = (minutes: number): string => { const t = Math.max(0, Math.round(minutes)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
export function asOfText(iso: string | null): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(ms) ? "—" : new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(ms);
}

const SourceGlyph = ({ kind }: { kind: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-graphite">
    {kind === "oura" ? <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3" /></>
      : kind === "manual" ? <><path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5Z" /><path d="M14.5 6.5 17.5 9.5" /></>
        : kind === "apple_health_shortcut" || kind === "health_auto_export" || kind === "apple_healthkit"
          ? <path d="M12 20.5 4.8 13.3a4.6 4.6 0 1 1 6.5-6.5l.7.7.7-.7a4.6 4.6 0 1 1 6.5 6.5Z" /> : <circle cx="12" cy="12" r="8.5" strokeDasharray="2 3" />}
  </svg>
);

export function todayCardRows(day: DailyHealthRow | null, weightUnit: WeightUnit = "lb"): TodayCardRow[] {
  const metrics: Array<[string, string, string | null, string | null]> = [
    ["step_count", "Steps", day?.steps == null ? null : `${int(day.steps)} steps`, null],
    ["active_energy", "Device active energy", day?.active_kcal == null ? null : `${int(day.active_kcal)} kcal`, "Device estimate · not added to your food target"],
    ["sleep_asleep", "Sleep", day?.sleep_minutes == null ? null : sleepText(day.sleep_minutes), null],
    ["body_mass", "Weight", day?.body_mass_kg == null ? null : formatWeight(day.body_mass_kg, weightUnit), null],
  ];
  return metrics.flatMap(([key, label, value, meta]) => {
    if (value === null) return [];
    const origin = provenanceOf(day)[key];
    return [{ key, label, value, source: sourceLabel(origin?.kind ?? "unknown"), asOf: origin?.end ?? null, meta }];
  });
}

export default function BodyTodayCardView({
  day, tdeeKcal = null, tdeeLine = null, profileError = false, offline = false,
  fetchedAt = null, stale = false, loading = false, weightUnit = "lb",
}: {
  weightUnit?: WeightUnit; day: DailyHealthRow | null; tdeeKcal?: number | null; tdeeLine?: TdeeLine | null;
  profileError?: boolean; offline?: boolean; fetchedAt?: string | null; stale?: boolean; loading?: boolean;
}) {
  const rows = todayCardRows(day, weightUnit);
  return (
    <section className="shell"><a href="/train" className="tap surface flex flex-col gap-2 px-5 py-4 no-underline">
      <span className="flex items-center justify-between gap-2"><span className={LABEL}>Body</span><span aria-hidden="true" className={LABEL}>View</span></span>
      {loading ? <span className={LABEL}>Loading…</span> : <>
        {(offline || stale) && <span className={LABEL}>{fetchedAt ? `Offline — last synced ${lastSeen(fetchedAt)}.` : "Offline — showing your last saved data."}</span>}
        {!rows.length ? <span className={LABEL}>No body data yet — connect a source in Settings.</span> : <span className="flex flex-col">
          {rows.map((row, i) => <span key={row.key} className={`flex items-center justify-between gap-3 py-2 ${i === 0 ? "" : "border-t border-hairline"}`}>
            <span className={`flex items-center gap-2 ${LABEL}`}><SourceGlyph kind={provenanceOf(day)[row.key]?.kind ?? "unknown"} />{row.label}</span>
            <span className="flex flex-col items-end">
              <span className="text-caption font-normal text-charcoal tabular-nums"><KcalText text={row.value} /></span>
              <span className={LABEL}>{row.meta ?? `${row.source} · as of ${asOfText(row.asOf)}`}</span>
            </span>
          </span>)}
        </span>}
      </>}
      <span className={LABEL}>{tdeeLine !== null ? <KcalText text={tdeeLineText(tdeeLine)} />
        : tdeeKcal !== null ? <KcalText text={`Burns about ${int(tdeeKcal)} kcal a day`} />
          : profileError ? "Couldn't read your profile — open Train" : "Still learning your burn"}</span>
    </a></section>
  );
}
