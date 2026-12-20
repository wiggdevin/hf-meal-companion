"use client";

import { starterReadiness } from "@/lib/foods/starter-availability";
import type { Starter, StarterMark } from "@/lib/foods/starter";
import type { FoodRole } from "@/lib/foods";

const ROLE_LABEL: Record<FoodRole, { one: string; many: string }> = {
  protein: { one: "protein", many: "proteins" },
  carb: { one: "carb", many: "carbs" },
  fat: { one: "fat", many: "fats" },
};

export function FoodsPickHint({ choices, marks, plannedMeals = 0 }: {
  choices: readonly Starter[]; marks: Record<string, StarterMark>; plannedMeals?: number;
}) {
  const readiness = starterReadiness(marks, choices, plannedMeals);
  const open = readiness.rows.filter((r) => r.left > 0);
  const say = (r: (typeof readiness.rows)[number]) =>
    `${r.left}${r.have > 0 ? " more" : ""} ${r.left === 1 ? ROLE_LABEL[r.role].one : ROLE_LABEL[r.role].many}`;
  return <div className="flex flex-col gap-1" data-testid="foods-pick-hint">
    <p role="status" aria-live="polite" className="m-0 text-caption text-graphite">
      {readiness.starterFree
        ? "Nothing fits your food rules right now, so there is nothing to pick. Tap Done to finish and add foods later."
        : open.length > 0 ? `Pick ${open.map(say).join(", ")} to finish.` : "That's enough. Tap Done when you're ready."}
    </p>
    <p className="m-0 text-caption text-graphite" aria-label="Picks so far">
      {readiness.rows.filter((r) => r.available > 0)
        .map((r) => `${ROLE_LABEL[r.role].many[0].toUpperCase()}${ROLE_LABEL[r.role].many.slice(1)} ${Math.min(r.have, r.need)}/${r.need}`)
        .join(" · ")}
    </p>
    {!readiness.starterFree && readiness.rows.filter((r) => r.available < 2).map((r) => (
      <p key={r.role} className="m-0 text-caption text-graphite">
        {r.available === 0 ? `Your food rules leave no ${ROLE_LABEL[r.role].many}, so we'll skip them.`
          : `Your food rules leave only ${r.available} ${ROLE_LABEL[r.role].one}, so that's all you need.`}
      </p>
    ))}
  </div>;
}
