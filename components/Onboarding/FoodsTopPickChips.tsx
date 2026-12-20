"use client";

import { useId, useState } from "react";
import { dbFood } from "@/lib/food-db";
import type { Starter, StarterMark } from "@/lib/foods/starter";
import { FoodsPickHint } from "@/components/Onboarding/FoodsPickHint";
import { starterVarietyOrder } from "@/lib/foods/starter-variety";
import type { FoodRole } from "@/lib/foods";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import TileGrid from "./TileGrid";
import { foodShortName } from "./food-display-names";

const ROLES: readonly FoodRole[] = ["protein", "carb", "fat"];
const ROLE_HEADINGS: Record<FoodRole, string> = { protein: "Protein", carb: "Carb", fat: "Fat" };

export function topPickChoices(choices: readonly Starter[]): Starter[] {
  return ROLES.flatMap((role) => {
    const inRole = choices.filter((i) => i.role === role);
    return starterVarietyOrder([...inRole.filter((i) => i.default), ...inRole.filter((i) => !i.default)]).slice(0, 4);
  });
}

export { FoodsPickHint };

export default function FoodsTopPickChips({ choices, marks, onMark }: {
  choices: readonly Starter[]; marks: Record<string, StarterMark>; onMark: (id: string, mark: StarterMark) => void;
}) {
  const [browsing, setBrowsing] = useState(false); const panelId = useId();
  const picks = topPickChoices(choices); const pickedIds = new Set(picks.map((i) => i.id)); const more = choices.filter((i) => !pickedIds.has(i.id));
  const tiles = more.map((i) => { const full = dbFood(i.id)?.name ?? i.id; return { id: i.id, label: foodShortName(i.id, full), ariaLabel: `Love ${full}` }; });
  const selected = new Set(more.filter((i) => marks[i.id] === "eats").map((i) => i.id));
  return <div className="flex flex-col gap-3" data-testid="foods-top-pick-chips">
    <p className="m-0 text-caption text-graphite">Tap the ones you love most.</p>
    <FoodsPickHint choices={choices} marks={marks} />
    {ROLES.map((role) => {
      const group = picks.filter((i) => i.role === role);
      if (group.length === 0) return null;
      return <section key={role} className="flex flex-col gap-2" aria-label={ROLE_HEADINGS[role]}>
        <h3 className="m-0 text-overline text-graphite">{ROLE_HEADINGS[role]}</h3>
        <div className="flex flex-wrap gap-2">
          {group.map((item) => {
            const name = dbFood(item.id)?.name ?? item.id;
            const loved = marks[item.id] === "eats";
            return <Button key={item.id} size="sm" variant={loved ? "primary" : "tertiary"} className="rounded-full"
              aria-label={`Love ${name}`} aria-pressed={loved} onClick={() => onMark(item.id, loved ? "neutral" : "eats")}>
              {foodShortName(item.id, name)}
            </Button>;
          })}
        </div>
      </section>;
    })}
    {more.length > 0 && <>
      <Button variant="tertiary" size="md" block className="min-h-11" aria-expanded={browsing} aria-controls={panelId}
        onClick={() => setBrowsing((o) => !o)}>{browsing ? "Show fewer" : "Browse more"}</Button>
      <DisclosurePanel id={panelId} open={browsing} keepMounted={false}>
        <TileGrid tiles={tiles} selected={selected} testId="food-top-pick-more" onToggle={(id, next) => onMark(id, next ? "eats" : "neutral")} />
      </DisclosurePanel>
    </>}
  </div>;
}
