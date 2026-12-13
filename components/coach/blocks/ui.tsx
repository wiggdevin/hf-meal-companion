"use client";

import type { CoachBlockContext } from "@/components/coach/blocks/context";
import type { UiBlockV1, UiNode, UiNoteNode, UiProgressNode } from "@/lib/coach/ui-blocks";
import { Button, ListRow, Surface } from "@/components/ui";
import KcalText from "@/components/ui/KcalText";
import MealNutritionDivider, { MealCalories } from "@/components/ui/MealNutritionDivider";

const NUTRIENT: Record<UiProgressNode["items"][number]["nutrient"], { name: string; unit: string; role: string }> = {
  kcal: { name: "Calories", unit: "kcal", role: "kcal" },
  protein: { name: "Protein", unit: "g", role: "macro-protein" },
  carbs: { name: "Carbs", unit: "g", role: "macro-carbs" },
  fat: { name: "Fat", unit: "g", role: "macro-fat" },
};
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

const TEXT: Record<"body" | "caption" | "eyebrow", string> = {
  body: "m-0 text-body-md text-charcoal",
  caption: "m-0 text-caption text-muted",
  eyebrow: "m-0 text-eyebrow font-semibold uppercase tracking-eyebrow text-muted",
};

/** The `note` part: a short line on the inset step. The meal card's tray draws it too (lib/today/meal-note.ts). */
export function UiNote({ node, bare = false }: { node: UiNoteNode; bare?: boolean }) {
  const body = <>
    {node.eyebrow && <p className={TEXT.eyebrow}>{node.eyebrow}</p>}
    <p className="m-0 text-body-md text-charcoal">{node.text}</p>
  </>;
  // Bare: already on an inset face (the meal card's tray), so no second step.
  if (bare) return <div data-ui-note="true" className="flex flex-col gap-1">{body}</div>;
  return <Surface nested className="flex flex-col gap-1 px-3 py-3">{body}</Surface>;
}

/**
 * Draws one generative-UI node with the primitives (lib/coach/ui-blocks uiNodeSchema). A button
 * sends its label back as the reply: the coach then acts through its normal, grounded actions,
 * so a card can never apply anything on its own.
 */
function Node({ node, ctx }: { node: UiNode; ctx: CoachBlockContext }) {
  switch (node.type) {
    case "card":
      return (
        <Surface className="flex flex-col gap-3 px-4 py-4">
          {node.title && <h3 className="section-title m-0 text-heading-sm font-semibold leading-heading-sm tracking-heading-sm">{node.title}</h3>}
          {node.children.map((child, i) => <Node key={i} node={child as UiNode} ctx={ctx} />)}
        </Surface>
      );
    case "text":
      return <p className={TEXT[node.variant]}>{node.text}</p>;
    case "metric_row":
      return (
        <dl className="m-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${node.items.length}, minmax(0, 1fr))` }}>
          {node.items.map((item) => (
            <div key={item.label} className="flex min-w-0 flex-col">
              <dt className="text-tiny text-muted">{item.label}</dt>
              <dd className="m-0 text-body-md font-medium tabular-nums text-charcoal">
                <KcalText text={item.value} />{item.delta && <span className="ml-1 text-tiny text-muted">{item.delta}</span>}
              </dd>
            </div>
          ))}
        </dl>
      );
    case "food_item":
      return <ListRow title={node.name} meta={node.detail} trailing={node.grams ? `${node.grams} g` : undefined} />;
    case "list":
      return (
        <div className="flex flex-col">
          {node.rows.map((row, i) => <ListRow key={i} title={row.title} meta={row.meta} trailing={row.trailing} />)}
        </div>
      );
    case "meal":
      // The meal card's own parts (components/ui/MealNutritionDivider), so a meal reads the same in
      // chat as on Today: name and calorie figure, then the Protein / Carbs / Fat panel.
      return (
        <div data-ui-meal="true" className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              {node.eyebrow && <p className={TEXT.eyebrow}>{node.eyebrow}</p>}
              <h4 className="m-0 font-display text-title font-semibold text-charcoal">{node.name}</h4>
            </div>
            <MealCalories kcal={node.kcal} />
          </div>
          <MealNutritionDivider macros={{ kcal: node.kcal, protein: node.protein, carbs: node.carbs, fat: node.fat }} />
          {node.items && node.items.length > 0 && <p className={TEXT.caption}>{node.items.join(" · ")}</p>}
        </div>
      );
    case "progress":
      return (
        <dl data-ui-progress="true" className="m-0 flex flex-col gap-3">
          {node.items.map((item) => {
            const meta = NUTRIENT[item.nutrient];
            const share = Math.min(100, Math.round((item.value / item.target) * 100));
            return (
              <div key={item.nutrient} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-caption text-muted">{meta.name}</dt>
                  <dd className="m-0 text-body-md font-medium tabular-nums text-charcoal">
                    {fmt(item.value)}<span className="text-caption text-muted"> / {fmt(item.target)} {meta.unit}</span>
                  </dd>
                </div>
                <div role="progressbar" aria-label={meta.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}
                  aria-valuetext={`${fmt(item.value)} of ${fmt(item.target)} ${meta.unit === "g" ? "grams" : "kcal"}`}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-hairline">
                  <div className={`h-full rounded-full bg-current ${meta.role}`} style={{ width: `${share}%` }} />
                </div>
              </div>
            );
          })}
        </dl>
      );
    case "note":
      return <UiNote node={node} />;
    case "button_group":
      // Choices answer the latest reply only, like quick_replies (review s1 #10).
      if (!ctx.isLatestAssistant) return null;
      return (
        <div className="flex flex-col gap-2">
          {node.actions.map((action) => (
            <Button key={action.id} variant={action.variant} onClick={() => ctx.sendText(action.label)}>
              {action.label}
            </Button>
          ))}
        </div>
      );
  }
}

export default function UiBlock({ block, ctx }: { block: UiBlockV1; ctx: CoachBlockContext }) {
  return <div className="dash-answer"><Node node={block.root} ctx={ctx} /></div>;
}
