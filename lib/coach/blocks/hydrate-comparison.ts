import { uiBlockV1Schema, type UiBlockV1 } from "@/lib/coach/ui-blocks";

type Totals = { kcal: number; protein: number; carbs: number; fat: number };
export function hydrateComparison(id: string, composed: readonly { totals: Totals }[]): UiBlockV1 | null {
  if (composed.length < 2) return null;
  const children = composed.slice(0, 4).flatMap(({ totals }, i) => [
    { type: "text" as const, variant: "eyebrow" as const, text: `Option ${i + 1}` },
    { type: "metric_row" as const, items: [
      { label: "kcal", value: `${Math.round(totals.kcal)}` },
      { label: "protein", value: `${Math.round(totals.protein)}g` },
      { label: "carbs", value: `${Math.round(totals.carbs)}g` },
      { label: "fat", value: `${Math.round(totals.fat)}g` },
    ] },
  ]);
  const parsed = uiBlockV1Schema.safeParse({ kind: "ui", v: 1, id, root: { type: "card", title: "Compare", children } });
  return parsed.success ? parsed.data : null;
}
