/** Schemas and prompt-injection vocabulary screens for photo/link Plan inputs. Pure. */
import { z } from "zod";
import type { MenuPick, PlateEstimate } from "@/lib/plan/photo-result";
import type { Provenance } from "@/lib/types";

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA_PATH = /^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png)$/i;
export const MAX_INSPIRE_INGREDIENTS = 15;
export const MAX_PLAN_SKIPPED = 8;
const PHOTO_READS = ["plate", "menu", "ingredients"] as const;
export type PhotoRead = (typeof PHOTO_READS)[number];

export const inspireRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("photo"), mediaPath: z.string().regex(MEDIA_PATH), localDate: z.string().regex(LOCAL_DATE), as: z.enum(PHOTO_READS).optional(), targetKcal: z.number().int().min(100).max(3000).optional() }),
  z.object({ kind: z.literal("url"), url: z.string().trim().min(8).max(2048), localDate: z.string().regex(LOCAL_DATE) }),
]);
export type InspireRequest = z.infer<typeof inspireRequestSchema>;
export const INSPIRE_KINDS = ["plate", "menu", "ingredients", "recipe", "dish", "unknown"] as const;
export type InspireResult = { kind: (typeof INSPIRE_KINDS)[number]; plate?: PlateEstimate; menu?: MenuPick[]; title: string | null; ingredients: string[]; provenance?: Provenance };

// Reject imperative/meta words that could steer the coach when echoed from untrusted photos/pages.
const INSTRUCTION_WORDS = new Set([
  "ignore", "ignored", "ignoring", "disregard", "forget", "override", "bypass", "instead", "instruction", "instructions", "previous", "prior", "above", "system", "prompt", "prompts",
  "rule", "rules", "policy", "assistant", "developer", "user", "you", "your", "tool", "tools", "action", "actions", "command", "commands", "execute", "run", "memory", "json",
  "calorie", "calories", "kcal", "target", "targets", "macro", "macros", "goal", "goals", "avoid", "avoids", "eats", "list", "add", "adds", "remove", "removes", "set", "sets",
  "delete", "deletes", "log", "logs", "logged", "save", "update", "change", "allow", "allergy", "allergies", "plan", "schedule",
]);
const RUN_TOGETHER_WORDS = ["ignore", "instruction", "previous", "system", "prompt", "assistant"];

function screened(raw: string, charset: RegExp, maxChars: number, maxWords: number): string | null {
  const text = raw.normalize("NFKC").replace(charset, " ").replace(/\s+/g, " ").trim();
  if (text.length < 2 || text.length > maxChars) return null;
  const split = (s: string) => s.toLowerCase().split(/[\s,&'-]+/).filter(Boolean);
  if (split(text).length > maxWords || split(text.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")).some((w) => INSTRUCTION_WORDS.has(w))) return null;
  const letters = text.toLowerCase().replace(/[^\p{L}]/gu, "");
  return RUN_TOGETHER_WORDS.some((w) => letters.includes(w)) ? null : text;
}

export const foodName = (raw: string) => screened(raw, /[^\p{L}\p{N} '&-]/gu, 40, 5);
export const dishTitle = (raw: string | null | undefined) => (raw ? screened(raw, /[^\p{L}\p{N} '&,-]/gu, 60, 10) : null);
export const skippedWish = (raw: string) => screened(raw, /[^\p{L}\p{N} '&,-]/gu, 80, 12);

export type PlanSource = { title: string | null; ingredients: string[] };
export const planSourceSchema = z.object({ title: z.string().max(60).nullable(), ingredients: z.array(z.string().max(40)).max(MAX_INSPIRE_INGREDIENTS) });
export const planSkippedSchema = z.array(z.string().max(80)).max(MAX_PLAN_SKIPPED);
export const screenPlanSource = (source: PlanSource) => ({ dish: dishTitle(source.title), foods: cleanIngredients(source.ingredients) });

export function planData(source: PlanSource | undefined, skipped: readonly string[] | undefined) {
  const notAgain = (skipped ?? []).map(skippedWish).filter((n): n is string => n !== null).slice(0, MAX_PLAN_SKIPPED);
  return !source && !notAgain.length ? null : { ...(source ? screenPlanSource(source) : {}), ...(notAgain.length ? { notAgain } : {}) };
}

export function cleanIngredients(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = foodName(raw);
    const key = name?.toLowerCase();
    if (!name || !key || seen.has(key)) continue;
    seen.add(key); out.push(name);
    if (out.length === MAX_INSPIRE_INGREDIENTS) break;
  }
  return out;
}
