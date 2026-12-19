/** Stored `chart` blocks `chartBlockV1Schema` must refuse (each breaks one field of `VALID_TREND`). */
export const VALID_TREND = {
  kind: "chart", v: 1, id: "chart-valid", chart: "macros_trend", days: 14,
  start: "2026-09-06", end: "2026-09-19", focus: "protein",
  series: [
    { label: "Protein", points: [{ x: "2026-09-18", y: null, partial: true }, { x: "2026-09-19", y: 90.5 }] },
    { label: "Protein target", points: [{ x: "2026-09-19", y: 135 }] },
  ],
  unit: "g", caption: "Protein, carbs and fat, Sep 6 – Sep 19, 2026 (2 logged days)", partial: true,
} as const;
const many = (n: number) => Array.from({ length: n }, (_, i) =>
  ({ x: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), y: 1 }));
const pt = (x: string, y: number | null, partial?: boolean) =>
  [{ label: "Protein", points: [{ x, y, ...(partial === undefined ? {} : { partial }) }] }];
const wt = (x: string, y: number | null) =>
  ({ ...VALID_TREND, chart: "weight_trend", days: 30, series: [{ label: "Weight", points: [{ x, y }] }] });
const bad = (label: string, patch: Record<string, unknown>): [string, unknown] => [label, { ...VALID_TREND, ...patch }];
export const INVALID_CHART_BLOCKS: readonly [string, unknown][] = [
  bad("a fractional days", { days: 14.5 }), bad("days over 90", { days: 91 }),
  bad("a macros_trend window under 7 days", { days: 3 }), bad("days of 0", { chart: "kcal_week", days: 0 }),
  bad("an x that is not a date", { series: pt("protein", 1) }), bad("an impossible date", { series: pt("2026-02-30", 1) }),
  ["a weight point that is not a date", wt("yesterday", 60)], ["a null weight point", wt("2026-09-19", null)],
  bad("more than 120 points", { start: undefined, end: undefined, series: [{ label: "Protein", points: many(121) }] }),
  bad("more than 8 series", { series: Array.from({ length: 9 }, () => ({ label: "Protein", points: [] })) }),
  bad("a start after its end", { start: "2026-09-20" }), bad("a start that is not a date", { start: "Sep 6" }),
  bad("a start with no end", { end: undefined }), bad("an end with no start", { start: undefined }),
  bad("a range over 90 days", { start: "2026-06-20" }), bad("a point before the range", { series: pt("2026-09-05", 1) }),
  bad("a point after the range", { series: pt("2026-09-20", 1) }), bad("an unknown focus", { focus: "fibre" }),
  bad("a partial flag that is not true", { series: pt("2026-09-19", 1, false) }),
];
