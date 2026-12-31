import { describe, expect, it } from "vitest";
import { clientFiles, readClient, stripComments } from "./_harness";

const ALLOWED = [
  "smc:body_capability", "meal-companion:install-prompt-dismissed", "smc:device:", "smc:coach:return", "smc:u:",
  "meal-companion:install-prompt-opens", "meal-companion:install-prompt-last-open-at", "smc:legacy:", "smc-u-",
  "meal-companion:install-prompt-android-declined-at", "meal-companion:install-prompt-android-declined-meals",
  "meal-companion:onboarding-disposition:", "smc:coach:current:", "meal-companion:food-pref-refs", "smc:session-check",
  "meal-companion:synced", "meal-companion:outbox-queued", "meal-companion:targets-changed", "meal-companion:log-queued",
  "meal-companion:body-profile-changed", "meal-companion:settings-changed", "meal-companion:android-install-ready",
  "meal-companion:android-installed", "meal-companion:install-prompt-opens-changed", "smc:device", "smc:writer:",
];
// W056 inventory (scope details in docs/readiness/2026-10-11/w056-device-storage.md).
const STORAGE_FILES = [
  "lib/store.ts", "lib/coach-client.ts", "lib/barcode/scan-cache.ts", "lib/capture/drafts.ts", "lib/coach/action-receipt.ts",
  "lib/coach/apply-client.ts", "lib/coach/apply-shopping.ts", "lib/coach/line-chain.ts", "lib/coach/undo-client.ts",
  "lib/device/account-storage.ts", "lib/device/boot.ts", "lib/device/forget.ts", "lib/device/erase.ts", "lib/device/tab-signal.ts",
  "lib/device/legacy-recovery.ts", "lib/device/legacy-adoption.ts", "lib/design/ground-boot.ts", "lib/design/ground-pref.ts",
  "lib/device/writer-lock.ts", "lib/foods/pref-ref-store.ts", "lib/foods/starter-seed.ts", "lib/feedback-client.ts",
  "lib/health/capability.ts", "lib/log/held-log-intent.ts", "lib/profile/onboarding-state.ts", "lib/recipes/session-checks.ts",
  "lib/sync/idb.ts", "lib/training/tab-lock.ts", "components/AuthGate.tsx", "components/DayNutrients.tsx",
  "components/InstallPrompt.tsx", "components/InstallPromptCapture.tsx", "components/RecipeResults.tsx",
  "components/ShoppingRoot.tsx", "lib/shopping/recall-client.ts", "lib/shopping/week/memory.ts", "lib/shopping/week/places.ts", "lib/shopping/legacy-store-picks.ts",
  "lib/shopping/pantry-levels.ts", "components/coach/RoleConfirm.tsx", "components/coach/coach-resume.ts",
  "components/coach/taste-chips-storage.ts", "components/coach/MemoryLine.tsx", "components/Onboarding/v2/draft-store.ts", "components/today/care/sound.ts",
];
const LITERAL = /["'`]((?:smc|meal-companion)[:-][A-Za-z0-9_:.-]*)/g;
const STORAGE_USE = /\b(localStorage|sessionStorage|indexedDB)\b|\bopenDB\(/;

describe("storage key scoping (Phase 9 §0.4, W056)", () => {
  it("has no unscoped smc:/meal-companion: literal in client code", () => {
    const offenders = clientFiles().filter((f) => f !== "lib/device/legacy-adoption.ts").flatMap((file) =>
      [...stripComments(readClient(file)).matchAll(LITERAL)]
        .filter((m) => !ALLOWED.some((a) => m[1] === a || m[1].startsWith(a))).map((m) => `${file}: ${m[1]}`));
    expect(offenders).toEqual([]);
  });

  it("lists exactly the client files that use localStorage, sessionStorage or IndexedDB", () => {
    expect(clientFiles().filter((f) => STORAGE_USE.test(stripComments(readClient(f)))).sort())
      .toEqual([...STORAGE_FILES].sort());
  });
});
