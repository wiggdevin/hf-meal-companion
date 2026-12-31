"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { applyLogWeight, undoLogWeight } from "@/lib/coach/apply-body";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { LB_PER_KG, type WeightUnit } from "@/lib/health/units";
export type WeightToken = Parameters<typeof undoLogWeight>[0];
export type LoggedWeight = { token: WeightToken; note: string | null };
export type WeightWriter = { log: (kg: number) => Promise<LoggedWeight>; undo: (token: WeightToken) => Promise<void> };
export const MIN_KG = 20, MAX_KG = 400, WEIGH_IN_UNDO_MS = 8000;
export function parseWeight(raw: string, unit: WeightUnit): { kg: number } | { hint: string } {
  const text = raw.trim().replace(",", "."), amount = /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) return { hint: `Enter your weight in ${unit}.` };
  const kg = unit === "kg" ? amount : amount / LB_PER_KG;
  if (kg < MIN_KG || kg > MAX_KG) {
    const low = unit === "kg" ? MIN_KG : Math.ceil(MIN_KG * LB_PER_KG), high = unit === "kg" ? MAX_KG : Math.floor(MAX_KG * LB_PER_KG);
    return { hint: `Enter a weight between ${low} and ${high} ${unit}.` };
  }
  return { kg };
}
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
const tellPage = () => window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
export const coachWeightWriter: WeightWriter = {
  async log(kg) {
    const action: Extract<CoachAction, { kind: "log_weight" }> = { kind: "log_weight", kg, actionId: crypto.randomUUID(), flagged: [] };
    // Also after a refusal: a page that read the phone meanwhile shows the weight that did not save.
    const res = await applyLogWeight(action, { tz: zone(), now: new Date() }).finally(tellPage);
    if (res.status === "failed") throw new Error(res.reason);
    if (res.token.kind !== "log_weight") throw new Error("That weight did not save.");
    return { token: res.token as WeightToken, note: "partial" in res ? res.message : null };
  },
  // An Undo that fails on the targets can have taken the weight back already.
  undo: (token) => undoLogWeight(token).finally(tellPage),
};
