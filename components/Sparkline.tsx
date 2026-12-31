const round2 = (n: number) => Math.round(n * 100) / 100;
function scale(points: (number | null)[], width: number, height: number) {
  const values = points.filter((p): p is number => p !== null), min = Math.min(...values), span = Math.max(...values) - min;
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  return { known: values.length, x: (i: number) => round2(i * step), y: (p: number) => span === 0 ? height / 2 : round2(height - ((p - min) / span) * height) };
}

export function sparklineSegments(points: (number | null)[], width: number, height: number): string[] {
  const { known, x, y } = scale(points, width, height);
  if (known < 2) return [];
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  points.forEach((p, i) => {
    if (p === null) { if (run.length) { runs.push(run); run = []; } return; }
    run.push({ x: x(i), y: y(p) });
  });
  if (run.length) runs.push(run);
  return runs.map((r) => (r.length === 1 ? `M${r[0].x},${r[0].y} L${r[0].x},${r[0].y}` : r.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ")));
}

/** A reading with a gap on both sides is a dot. `mark` points one place out: a line down, and a dot where it has a value. */
export default function Sparkline({ points, width = 120, height = 28, stroke = "var(--color-primary)", label, className, mark = null }: {
  points: (number | null)[]; width?: number; height?: number; stroke?: string; label: string; className?: string; mark?: number | null;
}) {
  const at = scale(points, width, height), marked = mark === null ? null : points[mark];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" className={className} aria-label={label} style={{ overflow: "visible" }}>
      {sparklineSegments(points, width, height).map((d) => (
        <path key={d} d={d} fill="none" stroke={stroke} strokeWidth={/^M(\S+) L\1$/.test(d) ? 4 : 1.5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {mark !== null && <line data-mark={mark} x1={at.x(mark)} x2={at.x(mark)} y1={0} y2={height} stroke="var(--color-text-muted)" strokeWidth={1} />}
      {mark !== null && marked !== null && <circle cx={at.x(mark)} cy={at.y(marked)} r={3.5} fill={stroke} />}
    </svg>
  );
}
