import type { CSSProperties } from "react";
import "@/app/jados-coach.css";

/** Protein per day. A day without a full log shows a dash, never a zero. */
export default function ProteinChart({ week }: { week: readonly { date: string; label: string; value: number | null }[] }) {
  const logged = week.flatMap(({ value }) => (value === null ? [] : [value]));
  if (!logged.length) return null;
  const max = Math.max(...logged, 1), mean = Math.round(logged.reduce((a, b) => a + b, 0) / logged.length);
  return <div className="chart" role="img" aria-label={`Protein: ${logged.length} of 7 days, ${mean} grams average`}>
    <div className="row" aria-hidden="true"><b>Protein</b><small>{logged.length} of 7 days · {mean} g avg</small></div>
    <div className="bars" aria-hidden="true">{week.map(({ date, label, value }) => <div key={date} title={date}>
      <span>{value ?? "—"}</span>
      <i className="protein-bar" style={{ "--h": `${Math.round((64 * (value ?? 0)) / max)}px` } as CSSProperties} />
      <small>{label}</small></div>)}</div>
  </div>;
}
