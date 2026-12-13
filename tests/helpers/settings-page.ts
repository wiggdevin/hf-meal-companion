/** What `useSettingsController` returns once the store has been read, for tests that draw the real
 *  Settings page. Before that it returns null and the page draws nothing. */
import { defaultSettings } from "@/lib/store";

const noop = () => {};
export const loadedSettings = () => ({
  store: { version: 1, firstOpenedAt: "2026-09-01", settings: defaultSettings(), days: {}, foods: {} },
  settings: defaultSettings(), daily: null, targets: null, targetsLoadFailed: false, targetsStatus: "needs_profile",
  targetSaving: false, targetsPending: false, shownTrainingKcal: null, shownRestKcal: null, shownProteinG: null,
  retryTargets: noop, targetSheetOpen: false, saveError: null, floors: null, trainingResolved: null,
  restResolved: null, trainingCaption: null, restCaption: null, proteinCaption: null, trainingAlert: null,
  restAlert: null, anyPinned: false, canOpenTargets: false, targetInitial: null, bodySheetOpen: false,
  setBodySheetOpen: noop, loadSources: noop, writeProfile: noop, setTrainingKcal: noop, setRestKcal: noop,
  setProteinG: noop, toggleProteinLock: noop, resetTargets: noop, setShiftMinutes: noop, setSlotTime: noop,
  setMealsPerDay: noop, openTargetSheet: noop, closeTargetSheet: noop, saveTargets: noop,
});
