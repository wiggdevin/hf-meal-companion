export function sparklineSegments(points: (number | null)[], width: number, height: number): string[] {
  const values = points.filter((p): p is number => p !== null);
  if (values.length < 2) return [];
  const min = Math.min(...values), max = Math.max(...values), span = max - min;
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  points.forEach((p, i) => {
    if (p === null) { if (run.length) { runs.push(run); run = []; } return; }
    run.push({ x: Math.round(i * step * 100) / 100, y: span === 0 ? height / 2 : Math.round((height - ((p - min) / span) * height) * 100) / 100 });
  });
  if (run.length) runs.push(run);
  return runs.map((r) => (r.length === 1 ? `M${r[0].x},${r[0].y} L${r[0].x},${r[0].y}` : r.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ")));
}

export default function Sparkline({ points, width = 120, height = 28, stroke = "var(--color-primary)", label, className }: {
  points: (number | null)[]; width?: number; height?: number; stroke?: string; label: string; className?: string;
}) {
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" className={className} aria-label={label} style={{ overflow: "visible" }}>
      {sparklineSegments(points, width, height).map((d) => (
        <path key={d} d={d} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}
