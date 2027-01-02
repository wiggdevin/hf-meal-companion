/** Ensures every diet_prefs writer keeps taste, validates taste parsers, and tracks diet_prefs module inventory. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  fetch: vi.fn(), mutate: vi.fn(), flush: vi.fn(), sync: vi.fn(), loadStore: vi.fn(), saveStore: vi.fn(),
  account: { userId: "account-a", epoch: 1 },
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => mocked.account, accountFetch: mocked.fetch,
  accountJson: async (_h: unknown, r: Response) => r.json(), assertCurrent: () => undefined,
}));
vi.mock("@/lib/store", async (actual) => ({
  ...(await actual<typeof import("@/lib/store")>()), loadStore: mocked.loadStore, saveStore: mocked.saveStore,
}));
vi.mock("@/lib/sync/outbox", () => ({ mutateUserSettings: mocked.mutate, USER_SETTINGS_KEY: "user_settings" }));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: mocked.flush, syncOnce: mocked.sync }));

import { saveDiet } from "@/lib/foods/diet-client";
import { defaultSettings } from "@/lib/store";
import { buildCompletedSettings, createOnboardingState, onboardingReducer } from "@/lib/profile/onboarding-state";
import { settingsWithPrefsAnswers } from "@/lib/profile/onboarding-prefs-parse";
import { parseTaste, storedTasteKey, tasteDislike, tasteFrom } from "@/lib/profile/taste";
import {
  settingsProfileFromRow, settingsProfileToRow, settingsWithCookingEffort, type ProfileDietPrefs,
} from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";
import { dietPrefsWithWater } from "@/lib/water-prefs";

const TASTE = { dislikes: ["f:okra", "t:slimy", "t:spicy_hot"] };
const STORED: ProfileDietPrefs = { flags: ["vegetarian"], text: "No meat", lifestyle: { cookingEffort: "minimal" },
  water: { unit: "ml", goal: "manual" }, taste: TASTE as ProfileDietPrefs["taste"], agentStyle: "direct", agentFocus: ["cook", "spend"] };

beforeEach(() => {
  for (const m of [mocked.fetch, mocked.mutate, mocked.flush, mocked.sync, mocked.loadStore, mocked.saveStore]) m.mockReset();
});

describe("every diet_prefs writer keeps taste and the agent choices", () => {
  it("preserves them across sync, cooking effort, water, onboarding, saveDiet, and source spreads", async () => {
    const pulled = settingsProfileFromRow({ diet_prefs: STORED });
    expect([pulled.dietPrefs?.taste, settingsProfileToRow(pulled).diet_prefs]).toEqual([TASTE, STORED]);
    expect(settingsWithCookingEffort({ ...pulled }, "full").dietPrefs)
      .toEqual({ ...STORED, lifestyle: { cookingEffort: "full" } });
    expect(dietPrefsWithWater(STORED, { unit: "cups" })).toEqual({ ...STORED, water: { unit: "cups", goal: "manual" } });

    const base = { ...defaultSettings(), dietPrefs: STORED } as Settings;
    const next = settingsWithPrefsAnswers(base, { cuisines: ["italian"], dislikes: ["f:okra", "f:mushrooms"] });
    expect(next.dietPrefs).toEqual({ ...STORED, taste: { dislikes: [...TASTE.dislikes, "f:mushrooms"] } });
    expect([next.cuisines, settingsWithPrefsAnswers(base, { cuisines: null, dislikes: [] })]).toEqual([["italian"], base]);

    let state = createOnboardingState(defaultSettings());
    for (const action of [
      { type: "edit_body", key: "heightCm", value: "165" }, { type: "edit_body", key: "birthYear", value: "1996" },
      { type: "set_sex", value: "female" }, { type: "edit_weight", value: "132.277" },
      { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" },
      { type: "set_prefs_text", value: "Vegetarian" }, { type: "toggle_flag", flag: "vegetarian" },
    ] as const) state = onboardingReducer(state, action);
    const done = buildCompletedSettings({ ...defaultSettings(), dietPrefs: STORED }, state, new Date(2026, 9, 6, 9, 30));
    expect([(done.dietPrefs as ProfileDietPrefs).taste, (done.dietPrefs as ProfileDietPrefs).water,
      settingsProfileToRow(done).diet_prefs]).toEqual([TASTE, STORED.water, { ...STORED, text: "Vegetarian", lifestyle: undefined }]);

    mocked.flush.mockResolvedValue(true);
    mocked.loadStore.mockReturnValue({ settings: { dietPrefs: STORED } });
    mocked.fetch.mockResolvedValueOnce(Response.json({ dietPrefs: STORED, rev: 4 }))
      .mockResolvedValueOnce(Response.json({ dietPrefs: { ...STORED, flags: ["vegan"] }, rev: 5 }));
    mocked.mutate.mockImplementation(async (_h, edit) => edit({ rev: 4, diet_prefs: STORED }));
    await saveDiet(["vegan"], 4);
    expect((await mocked.mutate.mock.results[0].value).op.payload.diet_prefs).toEqual({ ...STORED, flags: ["vegan"] });

    expect(readFileSync("scripts/eval/coach-streak-jev.ts", "utf8"))
      .toMatch(/\.update\(\{ diet_prefs: \{ \.\.\.kept, flags \} \}\)/);
    expect(readFileSync("components/settings/WaterSection.tsx", "utf8"))
      .toMatch(/\{\s*\.\.\.\(store\.settings\.dietPrefs \?\? \{ flags: \[\] \}\), water: prefs \}/);
    const nonCanon = settingsProfileFromRow({ diet_prefs: { flags: [],
      taste: { dislikes: ["f:okra", "t:not_a_tag", "x:okra", "f:Okra", "f:okra"] } } as unknown as ProfileDietPrefs });
    expect([nonCanon.dietPrefs?.taste, settingsProfileToRow(nonCanon).diet_prefs?.taste])
      .toEqual([{ dislikes: ["f:okra", "f:Okra"] }, { dislikes: ["f:okra", "f:Okra"] }]);
    const odd = settingsProfileFromRow({ diet_prefs: { flags: [], taste: null } as unknown as ProfileDietPrefs });
    expect([odd.dietPrefs, settingsProfileToRow(odd).diet_prefs]).toEqual([{ flags: [] }, { flags: [] }]);
  });
});

describe("taste parser and diet_prefs inventory", () => {
  it("validates write syntax, jsonb safety, stored-key contract, lenient read, and module inventory", () => {
    expect([parseTaste({ dislikes: ["f:okra", "t:slimy"] }), parseTaste({}), parseTaste({ dislikes: ["f:🥑"] }),
      parseTaste({ dislikes: Array.from({ length: 50 }, (_, i) => `f:food ${i}`) })?.dislikes?.length,
      tasteFrom({ dislikes: Array.from({ length: 60 }, (_, i) => `f:food ${i}`) })?.dislikes?.length,
      tasteFrom({ dislikes: "nope" }), tasteFrom("nope"), storedTasteKey(`f:${"a".repeat(80)}`),
      storedTasteKey(`f:${"🥑".repeat(80)}`)]).toEqual([{ dislikes: ["f:okra", "t:slimy"] }, {}, { dislikes: ["f:🥑"] }, 50, 50,
      {}, null, `f:${"a".repeat(80)}`, `f:${"🥑".repeat(80)}`]);
    for (const bad of [
      { dislikes: Array.from({ length: 51 }, (_, i) => `f:food ${i}`) }, { dislikes: ["f:okra", "f:okra"] },
      { dislikes: ["t:crunchy_ish"] }, { dislikes: ["f:Okra"] }, { dislikes: ["f:okra, raw"] },
      { dislikes: ["okra"] }, { dislikes: [7] }, { dislikes: "f:okra" }, { dislikes: [], likes: ["f:kale"] },
      null, ["f:okra"], { dislikes: ["f:a\u0000b"] }, { dislikes: ["f:a\ud800b"] }, { dislikes: ["f:a\udc00b"] },
    ]) expect(parseTaste(bad)).toBeNull();
    for (const k of ["f:Okra", "f:green  beans", "f: okra", "f:okra, raw", "f:\u00a0x"]) {
      expect([storedTasteKey(k), tasteDislike(k)]).toEqual([k, null]);
    }
    for (const k of ["f:", "f:a\u0000b", "f:a\ud800b", "f:a\udc00", `f:${"a".repeat(81)}`, "t:nope", "x:okra", 7]) {
      expect(storedTasteKey(k)).toBeNull();
    }
    const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
    });
    const found = ["lib", "app", "components", "scripts"].flatMap(sources)
      .filter((f) => /\b(diet_prefs|dietPrefs)\b/.test(readFileSync(f, "utf8")))
      .map((f) => f.split(path.sep).join("/")).sort();
    expect(found.filter((f) => !CLASSIFIED.has(f))).toEqual([]);
  });

  const CLASSIFIED = new Set([
    "lib/sync/user-settings.ts", "lib/profile/onboarding-state.ts", "lib/foods/diet-client.ts", "lib/water-prefs.ts",
    "lib/profile/onboarding-prefs-parse.ts", "lib/water-client.ts", "components/settings/WaterSection.tsx",
    "lib/profile/leave-out-client.ts", "scripts/eval/coach-streak-jev.ts", "scripts/coach-live-check.ts", "scripts/eval/coach-streak-harness.ts",
    "components/Onboarding/ConversationalOnboarding.tsx", "components/Onboarding/OnboardingFlow.tsx", "lib/onboarding/prefill.ts", "lib/profile/prefs-client.ts", "lib/profile/taste-safety.ts",
    "lib/profile/taste-confirm.ts", "lib/profile/taste-dislike-remove.ts", "lib/sync/settings-intents.ts", "lib/profile/onboarding-client.ts",
    "scripts/audit/data-integrity.ts", "lib/profile/taste.ts", "lib/types.ts", "lib/store.ts", "lib/today/widget-prefs.ts",
    "lib/profile/stored-diet-flags.ts", "lib/server/dietary-profiles.ts", "lib/server/recipe-plan.ts", "lib/server/export.ts", "lib/server/export-tables.ts", "lib/server/log.ts",
    "lib/server/export-water.ts", "lib/server/candidate-foods.ts", "lib/server/meal-snapshot-v3.ts",
    "lib/server/recipe-candidates.ts", "lib/server/plan-menu.ts", "lib/server/coach-context.ts",
    "lib/coach/suggest-policy.ts", "lib/recipes/recipe-freshness.ts", "lib/recipes/accepted-client.ts",
    "lib/agent-prefs.ts", "lib/agent-prefs-client.ts", "app/settings/agent/page.tsx",
    "lib/foods/rule-marks.ts", "lib/foods/eligible-client.ts", "lib/foods/starter-seed.ts", "lib/foods/world/admission.ts",
    "app/api/foods/diet/route.ts", "components/AvoidsView.tsx", "components/settings/CuisinesSection.tsx",
    "components/MyFoods.rule-marks.ts", "lib/shopping/week/draft.ts", "lib/shopping/week/load.ts",
    "lib/favorite-meals-client.ts", "lib/trends/sources.ts", "components/HalalKosherNote.tsx", "lib/server/social-rule-check.ts",
    "lib/server/coach-body-chart.ts",
  ]);
});
