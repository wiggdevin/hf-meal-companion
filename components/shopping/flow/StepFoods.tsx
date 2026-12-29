"use client";
import { useId, useState, type ReactNode } from "react";
import { Check, Minus, Plus } from "lucide-react";
import FoodDisc from "@/components/shopping/FoodDisc";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { groupByAisle } from "@/lib/foods/aisle";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import type { WeekFood, WeekFoods } from "@/lib/shopping/week/foods";

export type StepFoodsProps = {
  /** Null while the week is being read. */
  week: WeekFoods | null; failed: boolean; onRetry: () => void;
  picked: ReadonlySet<string>; onPick: (food: WeekFood) => void;
  /** True while the foods of other days are counted: the ones on the screen are not the answer any more. */
  counting?: boolean;
  people: number; peopleMax: number; onPeople: (people: number) => void;
  days: number; daysMax: number; onDays: (days: number) => void;
  /** Stands between the size of the shop and its foods. */
  children?: ReactNode;
};
const FROM: Readonly<Record<WeekFoods["from"], string>> = {
  plan: "From the meals you have planned.", likes: "From the foods you like and eat often.",
  starters: "Good basics that fit your food rules.", none: "",
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const detail = (food: WeekFood) => [food.onList ? "On your list" : food.kitchen, food.amount,
  food.meals > 0 ? plural(food.meals, "meal", "meals") : null].filter(Boolean).join(" · ");

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const button = (step: 1 | -1, name: string, off: boolean) => <Button shape="circle" aria-label={name} disabled={off} onClick={() => onChange(value + step)}>
    {step < 0 ? <Minus size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}</Button>;
  return <div role="group" aria-label={label} className="flex items-center justify-between gap-3">
    <span className="text-body text-charcoal">{label}</span>
    <span className="flex items-center gap-2">{button(-1, `Fewer ${label.toLowerCase()}`, value <= min)}
      <output className="w-8 text-center text-body font-semibold tabular-nums text-charcoal">{value}</output>
      {button(1, `More ${label.toLowerCase()}`, value >= max)}</span>
  </div>;
}
function FoodRow({ food, on, onPick }: { food: WeekFood; on: boolean; onPick: () => void }) {
  const line = detail(food);
  return <li><button type="button" role="checkbox" aria-checked={on} onClick={onPick}
    aria-label={[food.name, line, food.mark && `${RULE_MARK_LABEL[food.mark.verdict]}: ${ruleMarkReason(food.mark)}`].filter(Boolean).join(", ")}
    className="tap flex min-h-14 w-full items-center gap-3 rounded-2xl py-1.5 text-left">
    <FoodDisc name={food.name} aisle={food.aisle} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={`text-body font-medium ${on ? "text-charcoal" : "text-muted"}`}>{food.name}</span>
      {line && <span className="text-tiny text-muted">{line}</span>}
      <RuleMark mark={food.mark} className="pt-0.5" />
    </span>
    <span aria-hidden="true" className="week-tick" data-on={on}>{on && <Check size={16} strokeWidth={2.6} />}</span>
  </button></li>;
}

/** Step 1: the week's foods, ticked already. The only questions are the two the app cannot know: how many people and days. */
export default function StepFoods({ week, failed, onRetry, picked, onPick, counting = false, people, peopleMax, onPeople, days, daysMax, onDays, children }: StepFoodsProps) {
  const [asking, setAsking] = useState(false), panelId = `${useId().replace(/:/g, "")}-size`;
  // A marked food is a row here too: a chip has no place for the reason, and a phone shows no tooltip.
  const chips = week?.more.filter((f) => !f.mark) ?? [], marked = week?.more.filter((f) => f.mark) ?? [];
  const size = `For ${plural(people, "person", "people")}, ${plural(days, "day", "days")}`;
  return <div className="flex flex-col gap-4">
    <div className="flex flex-col">
      <button type="button" aria-expanded={asking} aria-controls={panelId} onClick={() => setAsking((v) => !v)}
        className="tap week-size flex min-h-11 items-center justify-between gap-2 rounded-2xl px-4 text-left text-caption font-semibold text-charcoal">
        {size}<span className="font-medium text-muted">{asking ? "Done" : "Change"}</span></button>
      <DisclosurePanel id={panelId} open={asking} keepMounted={false} className="flex flex-col gap-2 px-1 pt-3">
        <Stepper label="People" value={people} min={1} max={peopleMax} onChange={onPeople} />
        <Stepper label="Days" value={days} min={1} max={daysMax} onChange={onDays} />
      </DisclosurePanel>
    </div>
    {children}
    {failed && <Notice tone="error" title="Your foods could not be checked." action={{ label: "Try again", onClick: onRetry }}>
      Nothing is picked until your food rules are read.</Notice>}
    {!failed && week === null && <div role="status" className="flex flex-col gap-3">
      <p className="m-0 text-caption text-muted">Picking your foods…</p>
      {[0, 1, 2, 3, 4].map((i) => <span key={i} aria-hidden="true" className="week-ghost" />)}
    </div>}
    {!failed && week?.from === "none" && <Notice tone="neutral" title="No foods to suggest yet.">
      Mark a few foods as Favorites, or type what you need on your list.</Notice>}
    {!failed && week && week.foods.length > 0 && <div className="flex flex-col gap-4" inert={counting} aria-busy={counting}>
      <p className="m-0 text-caption text-muted">{FROM[week.from]} Untick what you don&apos;t need.</p>
      {groupByAisle(week.foods, (f) => f.aisle).map((g) => <section key={g.aisle} aria-label={g.label} className="flex flex-col">
        <h3 className="m-0 pb-1 text-overline uppercase text-muted">{g.label}</h3>
        <ul className="m-0 flex list-none flex-col p-0">
          {g.items.map((food) => <FoodRow key={food.key} food={food} on={picked.has(food.key)} onPick={() => onPick(food)} />)}</ul>
      </section>)}
    </div>}
    {!failed && week && week.more.length > 0 && <section aria-label="You also like" className="flex flex-col gap-2" inert={counting}>
      <h3 className="m-0 text-overline uppercase text-muted">You also like</h3>
      {chips.length > 0 && <div className="flex flex-wrap gap-2">{chips.map((food) => {
        const on = picked.has(food.key);
        return <button key={food.key} type="button" aria-pressed={on} onClick={() => onPick(food)}
          className={`tap flex min-h-11 items-center gap-1.5 rounded-full px-4 text-caption ${on ? "chip-on" : "chip-idle"}`}>
          {on ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}{food.name}</button>;
      })}</div>}
      {marked.length > 0 && <ul className="m-0 flex list-none flex-col p-0">
        {marked.map((food) => <FoodRow key={food.key} food={food} on={picked.has(food.key)} onPick={() => onPick(food)} />)}</ul>}
    </section>}
    {!failed && week && week.leftOut > 0 && <p className="m-0 text-tiny text-muted">
      {plural(week.leftOut, "food", "foods")} left out because of your food rules.</p>}
  </div>;
}
