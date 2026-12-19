import type { Macros } from "@/lib/types";

export type DayProjection = { consumed: Macros; targets: Macros | null };
const ROWS: { key: keyof Macros; label: string; unit: string }[] = [
  { key: "kcal", label: "Calories", unit: "kcal" }, { key: "protein", label: "Protein", unit: "g" },
  { key: "carbs", label: "Carbs", unit: "g" }, { key: "fat", label: "Fat", unit: "g" },
];
const fmt = (v: number) => Math.round(v).toLocaleString("en-US");

export default function ProjectedDayTotals({ projection, added, replaced, label = "If logged" }: {
  projection: DayProjection; added: Macros | null; replaced?: Macros; label?: string;
}) {
  if (!projection.targets) return <p className="m-0 text-caption text-muted">Daily targets unavailable until your profile is complete.</p>;
  if (!added) return <p className="m-0 text-caption text-muted">Nutrition data unavailable for this projection.</p>;
  return <section className="surface rounded-[16px] p-4" aria-label="Projected day totals">
    <h3 className="m-0 mb-2 text-caption font-medium text-charcoal">{label}</h3>
    <div className="grid grid-cols-1 gap-1.5 text-caption tabular-nums min-[360px]:grid-cols-2">
      {ROWS.map(({ key, label: rowLabel, unit }) => {
        const before = projection.consumed[key], target = projection.targets![key];
        const after = Math.max(0, before - (replaced?.[key] ?? 0) + added[key]);
        const over = target > 0 && after > target;
        const n = (v: number) => (key === "kcal" && !over ? <span className="kcal font-semibold">{fmt(v)}</span> : fmt(v));
        return <p key={key} className={`m-0 ${over ? "text-alert" : "text-graphite"}`}
          data-over-goal={over ? (key === "kcal" ? "calories" : key) : undefined}
          aria-label={`${rowLabel} ${fmt(before)} to ${fmt(after)} of ${fmt(target)} ${unit}${over ? `, ${fmt(after - target)} ${unit} over` : ""}`}>
          {rowLabel} {n(before)} → {n(after)} / {n(target)} {unit}
        </p>;
      })}
    </div>
  </section>;
}
