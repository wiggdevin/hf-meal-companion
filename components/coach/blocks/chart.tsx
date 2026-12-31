"use client";
import MacroRings from "@/components/MacroRings";
import Sparkline from "@/components/Sparkline";
import BodyTrend from "@/components/coach/blocks/body-trend";
import { isBodyChart } from "@/lib/coach/blocks/hydrate-body-chart";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";
const CAPTION = "text-tiny font-normal text-muted";
const seriesMap = (s: ChartBlockV1["series"], label: string) =>
  new Map(s.find((r) => r.label.toLowerCase() === label)?.points.flatMap((p) => (p.y === null ? [] : [[p.x, p.y] as const])) ?? []);
const macrosOf = (b: ChartBlockV1, label: string): Macros | null => {
  const m = seriesMap(b.series, label), keys = ["protein", "carbs", "fat", "kcal"] as const;
  return keys.some((k) => !m.has(k)) ? null : Object.fromEntries(keys.map((k) => [k, m.get(k)])) as Macros;
};
export default function ChartBlock({ block }: { block: ChartBlockV1 }) {
  if (isBodyChart(block.chart)) return <BodyTrend block={block} chart={block.chart} />;
  if (!block.series.some((s) => s.points.length > 0)) return null;
  const pts = [...seriesMap(block.series, "weight").values()];
  const last = block.chart === "macros_today" ? seriesMap(block.series, "consumed").get("kcal") ?? null : pts.at(-1) ?? null;
  const aria = `${block.caption}; last value ${last ?? "unavailable"}${last === null ? "" : ` ${block.unit}`}`;
  if (block.chart === "macros_today") {
    const consumed = macrosOf(block, "consumed"), targets = macrosOf(block, "target");
    return consumed && targets ? <div className="flex flex-col gap-2" role="group" aria-label={aria}>
      <MacroRings consumed={consumed} targets={targets} partial={block.partial === true} />
      <p className={`m-0 px-1 ${CAPTION}`}>{block.caption}</p>
    </div> : null;
  }
  return <figure className="shell m-0" aria-label={aria}><div className="surface card-sm card-ivory flex flex-col">
    <Sparkline points={pts} width={280} height={56} label={aria} /><figcaption className={CAPTION}>{block.caption}</figcaption>
  </div></figure>;
}
