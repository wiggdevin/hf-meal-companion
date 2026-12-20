import { vi } from "vitest";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import type { SaveOnboardingPlanDeps } from "@/lib/onboarding/save-plan";

export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const RULES = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
export const SIX = { "chicken-breast-roasted": "eats", "turkey-breast-roasted": "eats",
  "white-rice-cooked": "eats", "brown-rice-cooked": "eats", "olive-oil": "eats", "avocado-oil": "eats" } as const;
export const PEANUT_ONLY = { ...SIX, "peanut-butter": "eats" } as const;
export const baseInput = (extra: Record<string, unknown> = {}, settings = defaultSettings()) =>
  ({ settings, onboardingState: createOnboardingState(settings), ...extra });
export const pilot = (marks: Record<string, "eats" | "avoid">, extra: Record<string, unknown> = {}) =>
  baseInput({ starter: { status: "pilot" as const, marks, plannedCount: 0 }, ...extra });
export const makeInput = (extra: Record<string, unknown> = {}) => pilot(SIX, extra);
export const refuseWith = (err: Error) => makeDeps({ persistPlan: vi.fn(async () => { throw err; }) });
export function makeDeps(overrides: Partial<SaveOnboardingPlanDeps> = {}, calls?: string[]): SaveOnboardingPlanDeps {
  const rec = (t: string) => calls?.push(t);
  return {
    persistPlan: vi.fn(async () => {
      rec("plan");
      return { settings: defaultSettings(), constraintsSaved: true, ...(calls ? { stamp: async () => { rec("stamp"); } } : {}) };
    }),
    retryConstraints: vi.fn(async () => { rec("retry"); return true; }),
    readRules: vi.fn(async () => { rec("read"); return { profile: RULES, instances: [] }; }),
    writeStarter: vi.fn(async () => { rec("foods"); return 2; }),
    deliverWrites: vi.fn(async () => { rec("deliver"); return { delivered: true, pending: { userSettings: 0, foodMembership: 0 } }; }),
    marksStand: vi.fn(() => true),
    mirrorOnboardedAt: vi.fn(async () => { rec("mirror"); return "2026-10-07T00:00:00.000Z"; }),
    ...overrides,
  };
}
