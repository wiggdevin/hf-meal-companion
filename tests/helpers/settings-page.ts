/** Default loaded return value of `useSettingsController` for Settings page tests. */
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

const noop = () => {};
/** A person who finished setup, with every answer that targets need. */
export const finishedSettings = (): Settings => ({ ...defaultSettings(), onboardedAt: "2026-09-02T00:00:00.000Z", sex: "female", birthYear: 1994,
  heightCm: 168, weightKg: 72, activityLevel: "moderate", goal: "lose_fat", goalRateBpWeek: -50, trainingWeekdays: [1, 3] });
export const loadedSettings = () => ({
  store: { version: 1, firstOpenedAt: "2026-09-01", settings: defaultSettings(), days: {}, foods: {} },
  settings: defaultSettings(), daily: null, targets: null, targetsLoadFailed: false, targetsStatus: "needs_profile",
  targetSaving: false, targetsPending: false, shownTrainingKcal: null, shownRestKcal: null, shownProteinG: null,
  retryTargets: noop, targetSheetOpen: false, saveError: null, floors: null, trainingResolved: null,
  restResolved: null, trainingCaption: null, restCaption: null, proteinCaption: null, trainingAlert: null,
  restAlert: null, anyPinned: false, canOpenTargets: false, targetInitial: null, bodySheetOpen: false,
  setBodySheetOpen: noop, loadSources: noop, writeProfile: noop, setTrainingKcal: noop, setRestKcal: noop,
  setProteinG: noop, clearSaveError: noop, resetTargets: noop, setShiftMinutes: noop, setSlotTime: noop,
  setMealsPerDay: noop, openTargetSheet: noop, closeTargetSheet: noop, saveTargets: noop,
});
