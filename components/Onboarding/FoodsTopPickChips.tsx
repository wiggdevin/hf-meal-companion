"use client";

/**
 * Onboarding v2 lane 4 (BRIEF §4 "1:10–1:35", Resolved conflict #4): the pilot/open-world
 * equivalent of the legacy falling-food game — no new game surface, same safety-filtered starter
 * list (`choices`, already run through `starterChoices`), rendered as simple top-pick chips.
 * Owner-adopted default (LANES.md): pilot/open-world accounts get this, not the untested game.
 *
 * `choices` carries the same allergy exclusion the legacy game relies on — a confirmed allergy
 * removes the matching chip before this list ever renders, not after.
 */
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
/** Per role, so a clear profile (all-protein defaults happen to lead the STARTERS table) still
 *  offers something to love across every role, not 12 proteins and nothing else (GPT-6 Sol r1
 *  WARN — ran `topPickChoices` against a clear profile and got zero carbs, zero fats). */
const PER_ROLE_LIMIT = 4;

export function topPickChoices(choices: readonly Starter[]): Starter[] {
  const picks: Starter[] = [];
  for (const role of ROLES) {
    const inRole = choices.filter((item) => item.role === role);
    const defaults = inRole.filter((item) => item.default);
    const rest = inRole.filter((item) => !item.default);
    // Plate-variety order (onb3): four carbs used to be four starches, never a vegetable.
    picks.push(...starterVarietyOrder([...defaults, ...rest]).slice(0, PER_ROLE_LIMIT));
  }
  return picks;
}

export { FoodsPickHint };

const ROLE_HEADINGS: Record<FoodRole, string> = { protein: "Protein", carb: "Carb", fat: "Fat" };

export default function FoodsTopPickChips({ choices, marks, onMark }: {
  choices: readonly Starter[];
  marks: Record<string, StarterMark>;
  onMark: (id: string, mark: StarterMark) => void;
}) {
  const [browsing, setBrowsing] = useState(false);
  const panelId = useId();
  const picks = topPickChoices(choices);
  const pickedIds = new Set(picks.map((item) => item.id));
  const more = choices.filter((item) => !pickedIds.has(item.id));
  const tiles = more.map((item) => {
    const full = dbFood(item.id)?.name ?? item.id;
    return { id: item.id, label: foodShortName(item.id, full), ariaLabel: `Love ${full}` };
  });
  const selected = new Set(more.filter((item) => marks[item.id] === "eats").map((item) => item.id));
  return <div className="flex flex-col gap-3" data-testid="foods-top-pick-chips">
    <p className="m-0 text-caption text-graphite">Tap the ones you love most.</p>
    <FoodsPickHint choices={choices} marks={marks} />
    {ROLES.map((role) => {
      const group = picks.filter((item) => item.role === role);
      if (group.length === 0) return null;
      return <section key={role} className="flex flex-col gap-2" aria-label={ROLE_HEADINGS[role]}>
        <h3 className="m-0 text-overline text-graphite">{ROLE_HEADINGS[role]}</h3>
        <div className="flex flex-wrap gap-2">
          {group.map((item) => {
            const name = dbFood(item.id)?.name ?? item.id;
            const loved = marks[item.id] === "eats";
            return <Button key={item.id} size="sm" variant={loved ? "primary" : "tertiary"}
              className="rounded-full" aria-label={`Love ${name}`} aria-pressed={loved}
              onClick={() => onMark(item.id, loved ? "neutral" : "eats")}>
              {foodShortName(item.id, name)}
            </Button>;
          })}
        </div>
      </section>;
    })}
    {more.length > 0 && <>
      <Button variant="tertiary" size="md" block className="min-h-11" aria-expanded={browsing}
        aria-controls={panelId} onClick={() => setBrowsing((open) => !open)}>
        {browsing ? "Show fewer" : "Browse more"}
      </Button>
      <DisclosurePanel id={panelId} open={browsing} keepMounted={false}>
        <TileGrid tiles={tiles} selected={selected} testId="food-top-pick-more"
          onToggle={(id, next) => onMark(id, next ? "eats" : "neutral")} />
      </DisclosurePanel>
    </>}
  </div>;
}
