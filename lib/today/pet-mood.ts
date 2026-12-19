/** Companion mood and vitality from known day totals (shortfalls stay content, never sad). Pure. */
import { MASCOT_NAMES, mascotKeyOf, type MascotKey } from "@/lib/profile/mascot";
import type { Macros } from "@/lib/types";

export type PetMood = "content" | "joyful" | "sleepy";
export type PetWhen = "today" | "past" | "future";
export type PetDay = { targets: Macros; consumed: Macros; water?: { cups: number; goal: number }; partial?: boolean };
export type PetState = { mood: PetMood; vitality: number | null; line: string };
type Part = { score: number; weight: number };

export const PET_NAME = "Sprout";
const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const expectedShare = (hour: number) => clamp((hour - 9) / 11);

function part(value: number, target: number, expected: number, weight: number, lowerBound = false): Part | null {
  if (!(target > 0)) return null;
  if (expected < 0.1) return { score: 1, weight };
  const score = clamp(value / target / expected);
  return lowerBound && score < 1 ? null : { score, weight };
}

export function petState(day: PetDay, hour: number, when: PetWhen = "today", mascot?: MascotKey): PetState {
  const name = mascot === undefined ? PET_NAME : MASCOT_NAMES[mascotKeyOf(mascot)];
  if (when === "future") return { mood: "content", vitality: null, line: `${name} is waiting for this day.` };
  const expected = when === "past" ? 1 : expectedShare(hour);
  const over = day.targets.kcal > 0 && day.consumed.kcal / day.targets.kcal > 1.15;
  const fuel = part(day.consumed.kcal, day.targets.kcal, expected, 0.4, day.partial);
  const parts = [
    fuel && over ? { ...fuel, score: 0.6 } : fuel,
    part(day.consumed.protein, day.targets.protein, expected, 0.35, day.partial),
    day.water ? part(day.water.cups, day.water.goal, expected, 0.25) : null,
  ].filter((v): v is Part => v !== null);
  if (!parts.length) return { mood: "content", vitality: null, line: `${name} is here with you.` };
  const weight = parts.reduce((sum, p) => sum + p.weight, 0);
  const vitality = Math.round((parts.reduce((sum, p) => sum + p.score * p.weight, 0) / weight) * 100) / 100;
  if (when === "today" && (hour >= 21 || hour < 6)) return { mood: "sleepy", vitality, line: `${name} is asleep. Rest well.` };
  const past = when === "past";
  if (vitality >= 0.85 && !over) return { mood: "joyful", vitality, line: past ? "A well cared-for day." : `${name} is thriving today.` };
  return { mood: "content", vitality, line: past ? "A steady day." : `${name} is doing fine.` };
}

export const PET_ART: Record<PetMood, string> = {
  content: "/pet/sprout-content.webp", joyful: "/pet/sprout-joyful.webp", sleepy: "/pet/sprout-sleepy.webp",
};
