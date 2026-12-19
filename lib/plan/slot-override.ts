/** Per-date slot override helpers: immutable line edits and macro totals. Pure. */
import type { FoodComponent, Macros, SlotOverride } from "@/lib/types";

export type { SlotOverride };

const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const round1 = (n: number) => Math.round(n * 10) / 10;

export const componentsForSlot = (planned: FoodComponent[], override: SlotOverride | undefined) =>
  override?.followPlan ? planned : override?.components ?? planned;

export const sumComponents = (components: FoodComponent[]): Macros =>
  components.reduce<Macros>((t, c) => ({
    kcal: t.kcal + c.macros.kcal, protein: t.protein + c.macros.protein,
    carbs: t.carbs + c.macros.carbs, fat: t.fat + c.macros.fat,
  }), ZERO);

export const slotDifference = (actual: Macros, target: Macros | undefined): Macros | null =>
  target === undefined ? null : {
    kcal: actual.kcal - target.kcal, protein: actual.protein - target.protein,
    carbs: actual.carbs - target.carbs, fat: actual.fat - target.fat,
  };

export const replaceComponent = (components: FoodComponent[], index: number, next: FoodComponent) =>
  index < 0 || index >= components.length ? components : components.map((c, i) => (i === index ? next : c));

export const removeComponent = (components: FoodComponent[], index: number) =>
  index < 0 || index >= components.length ? components : components.filter((_, i) => i !== index);

export const addComponent = (components: FoodComponent[], next: FoodComponent) => [...components, next];

export function setComponentQty(component: FoodComponent, qty: number): FoodComponent {
  if (qty < 0 || component.qty <= 0) return component;
  const factor = qty / component.qty;
  return {
    ...component, qty,
    macros: {
      kcal: Math.round(component.macros.kcal * factor), protein: round1(component.macros.protein * factor),
      carbs: round1(component.macros.carbs * factor), fat: round1(component.macros.fat * factor),
    },
  };
}

export function stepComponent(components: FoodComponent[], index: number, delta: number): FoodComponent[] {
  if (index < 0 || index >= components.length) return components;
  const next = components[index].qty + delta;
  return next < 1 ? removeComponent(components, index) : replaceComponent(components, index, setComponentQty(components[index], next));
}
