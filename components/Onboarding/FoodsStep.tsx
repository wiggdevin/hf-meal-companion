"use client";

import { useMemo, useState } from "react";
import { dbFood } from "@/lib/food-db";
import { STARTERS, starterFillShortRoles, type Starter, type StarterMark } from "@/lib/foods/starter";
import { ROLE_LABELS, type FoodRole } from "@/lib/foods";
import Button from "@/components/ui/Button";
import SearchField from "@/components/ui/SearchField";
import { foodShortName } from "./food-display-names";
import { useFoodDiscArtReady } from "./food-disc-art";
import FoodDisc from "./FoodDisc";
import FallingFoodPile from "./FallingFoodPile";
import FoodsSafetyGate from "./FoodsSafetyGate";
import type { AllergySafetyAnswer } from "./AllergyConditionGate";

const ROLES: readonly FoodRole[] = ["protein", "carb", "fat"];
type FoodsStepProps = {
  choices: readonly Starter[]; marks: Record<string, StarterMark>; onMark: (id: string, mark: StarterMark) => void;
  plannedMeals?: number; safetyAnswered?: boolean; onRulesConfirmed?: () => Promise<unknown> | void; settled?: boolean; listed?: readonly string[];
};

const VarietyHint = ({ eligibleProteins }: { eligibleProteins: number }) => <>
  <p className="m-0 text-caption text-graphite">Choose at least two proteins, two carbs and two fats so your meals can vary.</p>
  {eligibleProteins < 2 && <p role="status" className="well m-0 p-4 text-caption text-graphite">
    Your current food rules leave {eligibleProteins} starter {eligibleProteins === 1 ? "protein" : "proteins"}.
    Go Back to Dietary preferences to review your rules, or Skip for now and add safe foods later.
  </p>}
</>;

function AvoidRound({ choices, marks, onMark }: FoodsStepProps) {
  useFoodDiscArtReady();
  return <div className="flex flex-col gap-4" data-testid="avoid-round">
    {ROLES.map((role) => {
      const items = choices.filter((i) => i.role === role);
      if (!items.length) return null;
      return <section key={role} aria-label={ROLE_LABELS[role]} className="flex flex-col gap-2">
        <h2 className="m-0 text-caption font-medium text-graphite">{ROLE_LABELS[role]}</h2>
        <div className="well grid grid-cols-3 gap-2 rounded-[16px] bg-red-wash p-2">
          {items.map((item) => {
            const full = dbFood(item.id)?.name ?? item.id;
            const pressed = marks[item.id] === "avoid";
            return <FoodDisc key={item.id} id={item.id} shortName={foodShortName(item.id, full)} label={`Never eat ${full}`}
              pressed={pressed} variant={pressed ? "danger" : "tertiary"} size="sm" onToggle={() => onMark(item.id, pressed ? "neutral" : "avoid")} />;
          })}
        </div>
      </section>;
    })}
  </div>;
}

function FallingFoodsStep({ choices, marks, onMark, plannedMeals, safetyAnswered = false, onRulesConfirmed }: FoodsStepProps) {
  const [round, setRound] = useState<"love" | "avoid">("love"); const [rereadFailed, setRereadFailed] = useState(false);
  const [safety, setSafety] = useState<{ confirmed: boolean; answer: AllergySafetyAnswer | null }>({ confirmed: false, answer: null });
  const eligibleProteins = useMemo(() => choices.filter((i) => i.role === "protein").length, [choices]);
  async function rulesConfirmed() {
    setRereadFailed(false); try { await onRulesConfirmed?.(); } catch { setRereadFailed(true); return; }
    setSafety((cur) => ({ confirmed: true, answer: cur.answer ?? "rule" }));
  }
  return <>
    {rereadFailed && <p role="alert" className="well m-0 mb-3 p-4 text-caption text-graphite">
      Couldn’t check your food rules. Check your connection, then confirm again.
    </p>}
    <FoodsSafetyGate confirmed={safetyAnswered || safety.confirmed} answer={safety.answer}
      onConfirmNone={() => setSafety({ confirmed: true, answer: "none" })}
      onAddRule={() => setSafety((cur) => ({ ...cur, answer: "rule" }))} onRulesConfirmed={() => { void rulesConfirmed(); }}>
      <div className="flex flex-col gap-4" data-testid="foods-step" data-round={round}>
        <p className="m-0 text-caption text-graphite">{round === "love" ? "Tap the ones you love most." : "Anything you never eat?"}</p>
        {round === "love" ? <FallingFoodPile choices={choices} marks={marks} onMark={onMark} plannedMeals={plannedMeals} />
          : <AvoidRound choices={choices} marks={marks} onMark={onMark} />}
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => { for (const id of starterFillShortRoles(choices, marks)) onMark(id, "eats"); }}>Pick for me</Button>
          <Button size="sm" variant="secondary" onClick={() => setRound(round === "love" ? "avoid" : "love")}>
            {round === "love" ? "Next: anything you never eat?" : "Back to loves"}
          </Button>
        </div>
        <VarietyHint eligibleProteins={eligibleProteins} />
      </div>
    </FoodsSafetyGate>
  </>;
}

function ClassicFoodsGrid({ choices, marks, onMark, settled = false, listed = [] }: FoodsStepProps) {
  const [search, setSearch] = useState(""); const query = search.trim().toLowerCase(); const allowed = new Set(choices.map((i) => i.id));
  const visible = query ? choices.filter((i) => dbFood(i.id)?.name.toLowerCase().includes(query)) : STARTERS.filter((i) => (marks[i.id] ?? "neutral") !== "neutral" || listed.includes(i.id));
  return <div className="flex flex-col gap-4">
    <p className="m-0 text-caption text-graphite">{settled ? "These are the foods you saved. Take a mark off to remove one, or add foods you eat or avoid."
      : "These are starting suggestions, not your preferences yet. Choose foods you eat and mark any to avoid."}</p>
    <label className="flex flex-col gap-1 text-caption text-graphite">
      Find a starter food<SearchField value={search} onValueChange={setSearch} label="Find a starter food" placeholder="Search foods" />
    </label>
    {ROLES.map((role) => {
      const items = visible.filter((i) => i.role === role);
      const selected = choices.filter((i) => i.role === role && marks[i.id] === "eats").length;
      return <section key={role} aria-label={ROLE_LABELS[role]} className="flex flex-col gap-2">
        <div className="flex justify-between text-caption text-graphite"><h2 className="m-0 font-medium">{ROLE_LABELS[role]}</h2><span>{selected} selected</span></div>
        {items.length ? items.map((item) => {
          const name = dbFood(item.id)?.name ?? item.id; const mark = marks[item.id] ?? "neutral";
          return <div key={item.id} className="surface flex items-center gap-2 rounded-[16px] p-2.5">
            <span className="min-w-0 flex-1 text-caption text-charcoal">{name}</span>
            <Button size="sm" aria-label={`I eat ${name}`} aria-pressed={mark === "eats"} variant={mark === "eats" ? "primary" : "tertiary"}
              disabled={!allowed.has(item.id)} onClick={() => onMark(item.id, mark === "eats" ? "neutral" : "eats")}>Eat</Button>
            <Button size="sm" aria-label={`Avoid ${name}`} aria-pressed={mark === "avoid"} variant={mark === "avoid" ? "danger" : "tertiary"}
              data-armed={mark === "avoid" ? "true" : undefined} onClick={() => onMark(item.id, mark === "avoid" ? "neutral" : "avoid")}>Avoid</Button>
          </div>;
        }) : <p className="m-0 text-caption text-muted">{query ? "No matching starter foods."
          : settled ? "None of your saved foods is on this list. Search to add foods that fit your rules." : "Search to add foods."}</p>}
      </section>;
    })}
    {!settled && <VarietyHint eligibleProteins={choices.filter((i) => i.role === "protein").length} />}
  </div>;
}

const CHAT_ONBOARDING_ON = process.env.NEXT_PUBLIC_CHAT_ONBOARDING === "1";
export default function FoodsStep(props: FoodsStepProps) { return CHAT_ONBOARDING_ON ? <FallingFoodsStep {...props} /> : <ClassicFoodsGrid {...props} />; }
export { FallingFoodsStep, ClassicFoodsGrid, STARTERS };
