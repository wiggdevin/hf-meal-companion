// @vitest-environment jsdom
/**
 * Lane 2 (onboarding bug fixes, A3): the legacy form's footer and copy.
 * - Opened over a screen (Settings › Edit profile, the Today invite) the footer offers Cancel,
 *   which leaves with nothing written — never "Skip for now", which writes a skipped onboarding.
 * - The optional foods step says "Favored", never "Favorites".
 * The health-round title and hidden Next are pinned in `legacy-safety.test.tsx` (A087).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
const persistence = vi.hoisted(() => ({
  persistCompletedOnboarding: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  persistSkippedOnboarding: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
const storedRead = vi.hoisted(() => ({
  value: { status: "ready", eligibility: { holds: [], minor: false } } as {
    status: "loading" | "ready" | "failed"; eligibility: TargetEligibility | null },
  refresh: vi.fn<() => Promise<TargetEligibility | null>>(async () => null),
}));
const STARTER_CHOICES = vi.hoisted(() => [
  { id: "p1", role: "protein" }, { id: "p2", role: "protein" }, { id: "p3", role: "protein" },
  { id: "p4", role: "protein" }, { id: "p5", role: "protein" }, { id: "p6", role: "protein" },
  { id: "c1", role: "carb" }, { id: "c2", role: "carb" }, { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
]);

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: navigation.replace }) }));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({ choices: STARTER_CHOICES,
    marks: Object.fromEntries(STARTER_CHOICES.map((choice) => [choice.id, "eats"])),
    mark: vi.fn(), retry: vi.fn(), reread: vi.fn(async () => STARTER_CHOICES), error: null }),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: "pilot", retry: vi.fn(), revalidate: vi.fn(async () => "pilot") }),
}));
// The picker stands in as one button: a saved profile (here, the kidney one) that calls back.
vi.mock("@/components/Onboarding/DietaryProfilePicker", () => ({
  default: ({ onRulesChanged }: { onRulesChanged?: () => void }) =>
    <button type="button" onClick={() => onRulesChanged?.()}>Save a dietary profile</button>,
}));
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({ ...storedRead.value, refresh: storedRead.refresh }),
}));
vi.mock("@/lib/sync/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sync/client")>()),
  flushOutboxNow: vi.fn(async () => true),
}));
vi.mock("@/lib/profile/onboarding-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/profile/onboarding-client")>()),
  persistCompletedOnboarding: persistence.persistCompletedOnboarding,
  persistSkippedOnboarding: persistence.persistSkippedOnboarding,
  mirroredOnboardedAt: vi.fn(async () => "2026-10-10T12:00:00.000Z"),
}));

import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

function profile(overrides: Partial<Settings> = {}): Settings {
  return { ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165, weightKg: 70,
    activityLevel: "moderate", goal: "lose_fat", goalRateBpWeek: -50, ...overrides };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 10, 12, 0));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  await resetTestAccount();
  persistence.persistSkippedOnboarding.mockReset();
  persistence.persistSkippedOnboarding.mockImplementation(async (base) => base);
  storedRead.value = { status: "ready", eligibility: { holds: [], minor: false } };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("A3: opened over a screen, the footer's way out is Cancel, never the first-run skip", () => {
  it("shows Cancel (not Skip for now) and leaves without writing a skipped onboarding", async () => {
    const onClose = vi.fn();
    render(<OnboardingFlow initial={1} initialSettings={profile()} returnTo="/settings"
      onFinished={vi.fn()} onClose={onClose} />);
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(persistence.persistSkippedOnboarding).not.toHaveBeenCalled();
  });

  it("keeps Skip for now on the first-run route", () => {
    render(<OnboardingFlow initial={1} initialSettings={profile()} />);
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});

describe("A3: the optional foods step says Favored", () => {
  it("never says Favorites", () => {
    render(<OnboardingFlow initial={4} initialSettings={profile()} />);
    const main = document.body.textContent ?? "";
    expect(main).toContain("Save ingredients you love as Favored whenever you like.");
    expect(main).not.toMatch(/Favorites/);
  });
});
