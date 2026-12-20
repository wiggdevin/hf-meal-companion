/** Bounds and screens untrusted plate-photo and menu-photo model outputs. Pure. */
import { dishTitle, foodName } from "@/lib/plan/inspire-types";
import type { Macros } from "@/lib/types";

export type PlateItem = { name: string; grams: number };
export type PlateEstimate = Macros & { title: string | null; items: PlateItem[] };
export type MenuPick = Macros & { name: string; tip: string | null; check: string | null };
export type RawMenuItem = RawMacros & { name: string; tip?: string | null; ingredients?: string[] };
export type MenuCandidate = MenuPick & { ingredients: string[] };
export type MenuVerdict = { blocked: boolean; check: string | null };
type RawMacros = { kcal?: unknown; protein?: unknown; carbs?: unknown; fat?: unknown };

export const MAX_PLATE_ITEMS = 8;
export const MAX_MENU_PICKS = 3;
export const PORTIONS = [{ factor: 0.5, label: "½×" }, { factor: 1, label: "1×" }, { factor: 1.5, label: "1½×" }] as const;
const TIP_REFUSED = ["ignore", "instruction", "previous", "system", "prompt", "assistant", "disregard", "override", "target", "allerg", "safe"];
const clamp = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
const macros = (r: RawMacros): Macros => ({ kcal: clamp(r.kcal, 4000), protein: clamp(r.protein, 300), carbs: clamp(r.carbs, 500), fat: clamp(r.fat, 300) });
export const scaleMacros = (m: Macros, f: number): Macros => ({ kcal: Math.round(m.kcal * f), protein: Math.round(m.protein * f), carbs: Math.round(m.carbs * f), fat: Math.round(m.fat * f) });

export function cleanPlate(raw: (RawMacros & { title?: string | null; items?: { name: string; grams: number }[] }) | null | undefined): PlateEstimate | null {
  if (!raw) return null;
  const items: PlateItem[] = [];
  for (const item of raw.items ?? []) {
    const name = foodName(item.name);
    const grams = clamp(item.grams, 2000);
    if (name && grams > 0 && !items.some((k) => k.name.toLowerCase() === name.toLowerCase())) items.push({ name, grams });
    if (items.length === MAX_PLATE_ITEMS) break;
  }
  const totals = macros(raw);
  return items.length && totals.kcal > 0 ? { title: dishTitle(raw.title), items, ...totals } : null;
}

export function cleanTip(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.normalize("NFKC").replace(/[^\p{L}\p{N} '&,.()-]/gu, " ").replace(/\s+/g, " ").trim();
  if (text.length < 4 || text.length > 80 || text.split(" ").length > 14) return null;
  const letters = text.toLowerCase().replace(/[^\p{L}]/gu, "");
  return TIP_REFUSED.some((w) => letters.includes(w)) ? null : text;
}

export function cleanMenu(raw: readonly RawMenuItem[] | null | undefined): MenuCandidate[] {
  const out: MenuCandidate[] = [];
  for (const item of raw ?? []) {
    const name = dishTitle(item.name);
    const numbers = macros(item);
    if (!name || numbers.kcal === 0 || out.some((k) => k.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, ...numbers, tip: cleanTip(item.tip), check: null, ingredients: (item.ingredients ?? []).map(foodName).filter((n): n is string => n !== null).slice(0, 12) });
  }
  return out;
}

export function pickFromMenu(candidates: readonly MenuCandidate[], targetKcal: number | undefined, verdict: (d: MenuCandidate) => MenuVerdict): MenuPick[] {
  const kept = candidates.map((dish) => ({ dish, judged: verdict(dish) })).filter(({ judged }) => !judged.blocked);
  const ranked = targetKcal ? [...kept].sort((a, b) => Math.abs(a.dish.kcal - targetKcal) - Math.abs(b.dish.kcal - targetKcal) || b.dish.protein - a.dish.protein) : kept;
  return ranked.slice(0, MAX_MENU_PICKS).map(({ dish, judged }) => ({ name: dish.name, kcal: dish.kcal, protein: dish.protein, carbs: dish.carbs, fat: dish.fat, tip: dish.tip, check: judged.check }));
}
