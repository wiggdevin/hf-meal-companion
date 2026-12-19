"use client";
import { useState } from "react";
import SlotCard from "@/components/SlotCard";
import type { FoodComponent, Macros, ResolvedSlot } from "@/lib/types";
import { GalleryBlock, GalleryMain } from "@/app/design/gallery-ui";
type Item = [string, number, FoodComponent["unit"], FoodComponent["role"], number, number, number, number];
const m = (kcal: number, protein: number, carbs: number, fat: number): Macros => ({ kcal, protein, carbs, fat });
const items = (rows: Item[]): FoodComponent[] => rows.map(([name, qty, unit, role, k, p, c, f]) => (
  { name, qty, unit, role, macros: m(k, p, c, f) }));
const sum = (parts: FoodComponent[]) => parts.reduce((t, p) => (
  m(t.kcal + p.macros.kcal, t.protein + p.macros.protein, t.carbs + p.macros.carbs, t.fat + p.macros.fat)), m(0, 0, 0, 0));
const LUNCH = items([["Chicken breast, roasted", 5, "oz", "protein", 230, 43, 0, 5],
  ["Brown rice, cooked", 1, "cup", "carb", 216, 5, 45, 2], ["Broccoli, steamed", 1, "cup", "free", 55, 4, 11, 1],
  ["Olive oil", 1, "tsp", "fat", 40, 0, 0, 5]]);
const BF = items([["Greek yogurt, plain", 1, "cup", "protein", 146, 20, 8, 4],
  ["Blueberries", 0.5, "cup", "carb", 42, 1, 11, 0], ["Granola", 0.25, "cup", "carb", 150, 4, 18, 7]]);
const DINNER = items([["Salmon fillet", 5, "oz", "protein", 290, 32, 0, 17],
  ["Sweet potato, baked", 1, "whole", "carb", 112, 2, 26, 0], ["Green beans", 1, "cup", "free", 31, 2, 7, 0]]);
const SNACK = items([["Apple", 1, "whole", "carb", 95, 0, 25, 0], ["Almond butter", 1, "tbsp", "fat", 98, 3, 3, 9]]);
const slot = (id: ResolvedSlot["slot"], label: string, time: string, name: string | null, components: FoodComponent[],
  extra: Partial<ResolvedSlot> = {}): ResolvedSlot => {
  const macros = sum(components);
  return { slot: id, label, time, components, macros, eaten: false,
    meal: name === null ? null : { id: `gallery-${id}`, name, slot: id, components, macros, prepMinutes: 15, tags: [] }, ...extra };
};
const BLOCKED = { verdict: "blocked" as const, reason: "Tree nuts are on your allergy list" };
const DAY_TOTALS = { consumed: m(338, 25, 37, 11), targets: m(1900, 150, 190, 60) };
const BF_NAME = "Greek yogurt, blueberries and granola", EATEN = { eaten: true, eatenAt: "08:12" };
type Fx = [string, string, "focus" | "standard", ResolvedSlot, ("Now" | "Next")?, string?, string?];
const FIXTURES: Fx[] = [
  ["Focus · next meal", "The current or next meal, promoted.", "focus",
    slot("meal-2", "Meal 2", "12:30", "Chicken, brown rice and broccoli", LUNCH), "Next"],
  ["Focus · now, eaten", "Ticked off.", "focus", slot("meal-1", "Meal 1", "08:00", BF_NAME, BF, EATEN), "Now"],
  ["Standard · later meal", "A meal that is not the focus.", "standard",
    slot("meal-3", "Meal 3", "18:30", "Salmon, sweet potato and green beans", DINNER)],
  ["Standard · eaten", "An earlier meal, done.", "standard", slot("meal-1", "Meal 1", "08:00", BF_NAME, BF, EATEN)],
  ["Standard · rule mark", "Saved content a current rule blocks.", "standard",
    slot("meal-4", "Meal 4", "15:30", "Apple with almond butter", SNACK, { ruleMark: BLOCKED, componentRuleMarks: [null, BLOCKED] })],
  ["Standard · plan miss", "The plate still misses its target.", "standard",
    slot("meal-5", "Meal 5", "20:30", "Apple with almond butter", SNACK), undefined, undefined,
    "This plate is 18 g short of protein inside usual portions."],
  ["Focus · nothing planned", "An empty focus slot.", "focus", slot("meal-2", "Meal 2", "12:30", null, []),
    "Next", "Add a breakfast starch or fruit to Favorites."],
  ["Standard · nothing planned", "An empty later slot.", "standard", slot("meal-4", "Meal 4", "15:30", null, [])]];
function GalleryCard({ fx: [title, , variant, initial, focusLabel, emptyReason, planMiss] }: { fx: Fx }) {
  const [shown, setShown] = useState(initial), [saved, setSaved] = useState(title.startsWith("Focus · next")), noop = () => {};
  return <SlotCard slot={shown} variant={variant} focusLabel={focusLabel} canSwap foods={{}}
    onToggleEaten={() => setShown((v) => ({ ...v, eaten: !v.eaten }))} onOpenSwap={noop} onTimeChange={noop}
    onPlanWithCoach={noop} onLogWhatYouAte={noop} onAteSomethingElse={noop} onClear={noop} onDelete={noop}
    onSaveComponents={(components) => setShown((v) => ({ ...v, components }))} dayTotals={DAY_TOTALS}
    emptyReason={emptyReason ?? null} planMiss={planMiss ?? null} favorite={{ on: saved, onToggle: () => setSaved((v) => !v) }} />; }
export default function MealCardsGallery() {
  return <GalleryMain title="Meal cards" className="harvest-ground min-h-dvh max-w-md gap-8 py-6" headingClass="font-display text-heading">
    {FIXTURES.map((fx) => <GalleryBlock key={fx[0]} title={fx[0]} note={fx[1]} className="gap-2"
      titleClass="m-0 text-heading-sm font-semibold text-charcoal"><GalleryCard fx={fx} /></GalleryBlock>)}</GalleryMain>; }
