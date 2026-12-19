"use client";

import { motion } from "motion/react";
import { linePaths, paddedRange, round, yOf } from "@/lib/charts/geometry";
import { fade } from "@/lib/design/motion";
import { ChartFrame, type ChartFrameProps } from "@/components/charts/TrendBars";
import styles from "@/components/charts/Charts.module.css";

export default function TrendLine({ maxGap, ...frame }: ChartFrameProps & { maxGap: number }) {
  const { cols, metric, selected } = frame;
  const values = cols.map((c) => c.value), [min, max] = paddedRange(values) ?? [0, 1];
  return <ChartFrame {...frame} pad={{ top: 16, bottom: 32 }}>{({ box, slots, reduce }) => <>
    <text className={styles.axisLabel} x={box.left} y={box.top - 4}>{max}</text>
    <text className={styles.axisLabel} x={box.left} y={box.bottom - 4}>{min}</text>
    {linePaths(values, box, min, max, maxGap).map((d, i) => <motion.path key={`${metric}-${i}`}
      className={styles.line} d={d} data-line={i} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
      transition={fade("base", reduce)} />)}
    {cols.map((col, i) => col.value === null ? null : <circle key={i} data-point={i}
      className={`${styles.dot} ${selected !== null && selected !== i ? styles.dimmed : ""}`}
      cx={round(slots[i].cx)} cy={round(yOf(col.value, min, max, box))} r={selected === i ? 5 : 4} />)}
  </>}</ChartFrame>;
}
