import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import { STARTERS, type StarterMark } from "@/lib/foods/starter";

export const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
export const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
export const TODAY_07 = new Date("2026-10-07T00:00:00.000Z");
export const TODAY_08 = new Date("2026-10-08T12:00:00.000Z");
export const EMPTY_RULES = {
  avoid_allergens: [] as string[], avoid_food_ref_ids: [] as string[],
  banned_categories: [] as string[], conditions: [] as string[], notes: null as string | null,
};
export const PICKABLE_CHOICES = [
  { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
  { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
  { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
] as const;
export const ALL_EATS_MARKS: Record<string, StarterMark> = {
  p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats",
};

export const btn = (n: string | RegExp) => screen.getByRole("button", { name: n }) as HTMLButtonElement;
export const qBtn = (n: string | RegExp) => screen.queryByRole("button", { name: n });
export const findBtn = (n: string | RegExp) => screen.findByRole("button", { name: n });
export const tap = (n: string | RegExp) => { fireEvent.click(btn(n)); };
export const findTap = async (n: string | RegExp) => { fireEvent.click(await findBtn(n)); };
export const fill = (l: string | RegExp, v: string) => { fireEvent.change(screen.getByLabelText(l), { target: { value: v } }); };
export const findFill = async (l: string | RegExp, v: string) => {
  fireEvent.change(await screen.findByLabelText(l), { target: { value: v } });
};
export const tid = (id: string) => screen.getByTestId(id);
export const qTid = (id: string) => screen.queryByTestId(id);
export const fTid = (id: string) => screen.findByTestId(id);
export const pressed = (n: string | RegExp) => btn(n).getAttribute("aria-pressed");
export const choicesFor = (ids: readonly string[]) => ids.map((id) => STARTERS.find((i) => i.id === id)!);
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
export function withFakeTimers(fn: () => void): void {
  vi.useFakeTimers();
  try { fn(); } finally { vi.useRealTimers(); }
}
export async function fillRemainingRequiredFacts(age = "34"): Promise<void> {
  await findFill("Age", age); tap("Next");
  await findTap("Prefer not to say");
  await findFill("Height", "5 5"); tap("Next");
  fill("Weight", "132"); tap("Next");
  await findBtn("That’s me");
}
export async function passPrefsBeats(): Promise<void> {
  for (const q of ["Any food rules you keep?", "Any foods you’d rather skip?", "Which cuisines do you love?"]) {
    await screen.findByText(q);
    tap("None of these");
  }
}
export async function passPlanBeats(): Promise<void> {
  await findTap("Skip this");
  await findTap("No, none of these");
  await fTid("pace-beat"); tap(/^(Use |Next)/);
  await findTap("Looks right");
  await passPrefsBeats();
}
