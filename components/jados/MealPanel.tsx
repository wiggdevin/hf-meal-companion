"use client";

import { useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import type { UiMealNode } from "@/lib/coach/ui-blocks";
import { illustrativeMealImage } from "@/lib/today/meal-art";
import { SPRINGS } from "@/lib/design/motion";
import MealPhoto from "@/components/ui/MealPhoto";
import { MealCalories, macroLabel } from "@/components/ui/MealNutritionDivider";
import MealFigureLine from "@/components/MealFigureLine";

const nutrients = ["protein", "carbs", "fat"] as const;

/** One typed meal, whether the server chose a show_card part or the day supplied a slot.
 * Interactive controls belong to the caller. No actions are derived from model text. */
export function MealPanel({ node, compact = false, expanded = false, schedule, favorite, titleClass, heading = "h3" }: {
  node: UiMealNode; compact?: boolean; expanded?: boolean;
  schedule?: ReactNode; favorite?: ReactNode; titleClass?: string; heading?: "h3" | "h4";
}) {
  const reduce = useReducedMotion();
  const photo = node.partialItems ? null : illustrativeMealImage(node.name, (node.items ?? []).map(name => ({ name })));
  const Heading = heading;
  const transition = reduce ? { duration: 0 } : SPRINGS.gentle;
  return <div className="meal-print" data-long={node.name.length > 24 || undefined} data-print={compact ? "small" : "cover"} data-meal-header="true" data-after-dark-hero="true">
    <div className="meal-copy">
      <Heading className={titleClass}>{node.name}</Heading>
      <div className="meal-time">{schedule ?? node.eyebrow}</div>
      <div data-meal-figures="" className="meal-energy" role="img" aria-label={macroLabel(node)}>
        <MealCalories kcal={node.kcal} />
        {compact && <MealFigureLine macros={node} full={expanded} />}
      </div>
    </div>
    <motion.div className="meal-disc" aria-hidden="true" layout={reduce ? false : "position"}
      initial={false} animate={{ rotate: compact && !reduce ? -10 : 0 }} transition={transition}>
      <MealPhoto src={photo} className="meal-cutout" compact={compact} transition={transition} />
      <span className="meal-seal" />
    </motion.div>
    {favorite}
    <div className="meal-data" data-after-dark-nutrition="true">
      {!compact && <dl data-macro-legend="true" aria-hidden="true">
        {nutrients.map(key => <div key={key}><dt>{key}</dt><dd>{Math.round(node[key])}g</dd></div>)}
      </dl>}
    </div>
  </div>;
}

/** Scratch state for this one response, never a grocery, pantry or logging write. */
function PrepList({ items, startOpen, partial }: { items: string[]; startOpen: boolean; partial?: boolean }) {
  const [checked, setChecked] = useState<number[]>([]);
  return <details className="meal-prep" open={startOpen || undefined}>
    <summary>{partial ? "First ingredients" : "Ingredients"} <span>{checked.length} / {items.length}</span><ChevronDown size={17} aria-hidden /></summary>
    <ul>{items.map((item, i) => <li key={i}>
      <label><input type="checkbox" checked={checked.includes(i)} onChange={() => setChecked(current =>
        current.includes(i) ? current.filter(n => n !== i) : [...current, i])} />
        <span aria-hidden="true"><Check size={15} strokeWidth={3} /></span>{item}</label>
    </li>)}</ul>
  </details>;
}

export default function GeneratedMeal({ node, heading = "h4" }: { node: UiMealNode; heading?: "h3" | "h4" }) {
  return <section className="generated-meal" data-ui-meal="true">
    <MealPanel node={node} heading={heading} />
    {/* History predates the server prep check. Keep old lists read-only. */}
    {!node.view && !!node.items?.length && <p className="m-0 p-3 text-caption">{node.items.join(" · ")}</p>}
    {node.view && !!node.items?.length && <PrepList key={JSON.stringify([node.name, node.items, node.view])}
      items={node.items} partial={node.partialItems} startOpen={node.view === "prep"} />}
  </section>;
}
