/**
 * The meals a person skips and brings back at once (P10, P11). The phone test writes them with the
 * phone's own writers and proves a real skip's token holds exactly these; the server test puts them in
 * the Undo record, which is that token as JSON (`inverseOf` in lib/coach/undo-types.ts).
 */
import type { SlotOverride } from "@/lib/types";

export const TYPED = "Stew of the house"; // no catalog and no list knows it
export const NOT_FAVORED = "Brown rice, cooked"; // the catalog knows it; not on the person's lists
export const PORK = "Pork loin, roasted";

const line = (name: string) => ({ name, qty: 50, unit: "g" as const, role: "free" as const,
  macros: { kcal: 50, protein: 5, carbs: 5, fat: 1 } });
const holds = (name: string): SlotOverride => ({ baseMealId: null, components: [line(name)] });

/** What the slot stores before the skip. An accepted recipe and a generated meal store nothing on the
 *  day (lib/recipes/accepted-overlay.ts is a projection), so their skip remembers null. */
export const stored: Record<"typed food" | "not Favored" | "accepted recipe" | "generated" | "pork", SlotOverride | null> = {
  "typed food": holds(TYPED), "not Favored": holds(NOT_FAVORED),
  "accepted recipe": null, generated: null, pork: holds(PORK),
};

/** A recipe that IS stored on the day. No phone writer found leaves this; a synced row may hold it. */
export const storedRecipe: SlotOverride = { baseMealId: "recipe:3f1b1a2c-0000-4000-8000-0000000000aa",
  title: "Green bowl", components: [{ name: "Green bowl", qty: 1, unit: "whole", role: "free",
    macros: { kcal: 500, protein: 30, carbs: 50, fat: 18 } }] };
