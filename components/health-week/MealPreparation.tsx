"use client";

import { useState } from "react";
import type { MealIdea } from "@/lib/shopping/week/quick-meals";

export const prepGuidance = "Use the listed portions. Check each label and follow its preparation and cooking instructions. If you’re unsure how to prepare an item, check before using it.";

export default function MealPreparation({ meal }: { meal: MealIdea }) {
  return <Preparation key={JSON.stringify([meal.mealKey, meal.ingredients])} meal={meal} />;
}

function Preparation({ meal }: { meal: MealIdea }) {
  const [prepared, confirm] = useState(false);
  const dish = prepared ? meal.afterPreparing() : null;
  return <div className="text-caption">
    <ul className="list-disc pl-5">{meal.ingredients.map((item, i) => <li key={i}>{item}</li>)}</ul>
    <p className="my-1">{prepGuidance} Check <a className="underline" target="_blank" rel="noreferrer"
      href="https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures">safe cooking and reheating temperatures</a>.</p>
    <label className="tap flex min-h-11 cursor-pointer items-center gap-2 py-2">
      <input type="checkbox" checked={prepared} onChange={e => confirm(e.target.checked)} />
      All ingredients are fully cooked or ready to eat. Show assembly steps.
    </label>
    {dish && <>
      <strong>{dish.title} · {dish.minutes} min to assemble</strong>
      <ol className="list-decimal pl-5">{dish.steps.map(step => <li className="mb-1" key={step}>{step}</li>)}</ol>
    </>}
  </div>;
}
