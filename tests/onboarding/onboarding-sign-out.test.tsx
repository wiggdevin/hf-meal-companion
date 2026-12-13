// @vitest-environment jsdom
/**
 * JA-011: every first-run onboarding step in both flows offers a quiet, keyboard-reachable
 * Sign out control (>= 44 px) wired to the same `signOutNotice` -> `signOutHere` departure path
 * used on Settings, keeping per-account local drafts scoped to their account.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
const signOutMocks = vi.hoisted(() => ({
  signOutHere: vi.fn<(auth: unknown, userId: string) => Promise<"none" | "leaving" | "blocked">>(),
  signOutNotice: vi.fn<(userId: string) => Promise<string | null>>(),
  auth: { signOut: vi.fn(), getSession: vi.fn() },
}));
const storedRead = vi.hoisted(() => ({
  value: { status: "ready", eligibility: { holds: [], minor: false } } as {
    status: "loading" | "ready" | "failed"; eligibility: TargetEligibility | null;
  },
  refresh: vi.fn<() => Promise<TargetEligibility | null>>(async () => null),
}));
const STARTER_CHOICES = vi.hoisted(() => [
  { id: "p1", role: "protein" }, { id: "p2", role: "protein" }, { id: "p3", role: "protein" },
  { id: "c1", role: "carb" }, { id: "c2", role: "carb" }, { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
]);

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: navigation.replace }) }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ auth: signOutMocks.auth }),
}));
vi.mock("@/lib/device/sign-out", () => ({
  signOutHere: signOutMocks.signOutHere,
  signOutNotice: signOutMocks.signOutNotice,
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({
    choices: STARTER_CHOICES,
    marks: Object.fromEntries(STARTER_CHOICES.map((choice) => [choice.id, "eats"])),
    mark: vi.fn(), retry: vi.fn(), reread: vi.fn(async () => STARTER_CHOICES), error: null,
  }),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: "pilot", retry: vi.fn(), revalidate: vi.fn(async () => "pilot") }),
}));
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({ ...storedRead.value, refresh: storedRead.refresh }),
}));
vi.mock("@/lib/profile/onboarding-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/profile/onboarding-client")>()),
  loadOnboardingSettings: vi.fn(async () => defaultSettings()),
}));

import OnboardingFlow, { readLegacyDraft } from "@/components/Onboarding/OnboardingFlow";
import DeviceStep from "@/components/Onboarding/DeviceStep";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

function profile(overrides: Partial<Settings> = {}): Settings {
  return {
    ...defaultSettings(),
    sex: "female",
    birthYear: 1996,
    heightCm: 165,
    weightKg: 70,
    activityLevel: "moderate",
    goal: "lose_fat",
    goalRateBpWeek: -50,
    ...overrides,
  };
}

function expectAccessibleQuietSignOut(button: HTMLElement): void {
  expect(button.tagName).toBe("BUTTON");
  expect((button as HTMLButtonElement).type).toBe("button");
  expect(button.getAttribute("tabindex")).not.toBe("-1");
  const classes = button.className.split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(["btn", "btn-ghost", "btn-sm", "min-h-11", "min-w-11"]));
}

beforeEach(() => {
  window.localStorage.clear();
  unbindAccount();
  bindAccount("user-onboarding-1");
  signOutMocks.signOutHere.mockReset().mockResolvedValue("leaving");
  signOutMocks.signOutNotice.mockReset().mockResolvedValue(null);
  storedRead.value = { status: "ready", eligibility: { holds: [], minor: false } };
});

afterEach(() => {
  cleanup();
  unbindAccount();
});

describe("first-run onboarding sign-out (JA-011)", () => {
  it.each([0, 1, 2, 3, 4, 5])("offers a quiet, reachable Sign out button on legacy onboarding step %i", (step) => {
    render(<OnboardingFlow initial={step} initialSettings={profile()} />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expectAccessibleQuietSignOut(signOut);
  });

  it("keeps Sign out reachable on the under-18 stop where the footer is hidden", () => {
    render(<OnboardingFlow initial={1} initialSettings={profile({ birthYear: 2015 })} />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expectAccessibleQuietSignOut(signOut);
  });

  it("offers Sign out on the first-run DeviceStep and omits it when OnboardingFlow is embedded over another screen", () => {
    const first = render(<OnboardingFlow initial={0} initialSettings={profile()} onFinished={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    first.unmount();

    render(<DeviceStep capability={{ enabled: true, ouraConfigured: false }} returnTo="/" onFinish={vi.fn()} showSignOut />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expectAccessibleQuietSignOut(signOut);
  });

  it("offers a quiet, reachable Sign out button on every beat of the conversational onboarding flow", async () => {
    render(<ConversationalOnboarding />);
    const openerSignOut = screen.getByRole("button", { name: "Sign out" });
    expectAccessibleQuietSignOut(openerSignOut);

    fireEvent.click(screen.getByRole("button", { name: "Keep my weight" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Back" })).toBeTruthy());
    expectAccessibleQuietSignOut(screen.getByRole("button", { name: "Sign out" }));
  });

  it("uses the existing sign-out path (signOutNotice -> signOutHere) and preserves per-account draft isolation", async () => {
    const handle = currentAccountOrNull()!;
    const fresh = createOnboardingState(defaultSettings());
    writeAccountItem(handle, "onboarding-legacy-draft", JSON.stringify({
      savedAt: Date.now(),
      state: { ...fresh, step: 1, body: { ...fresh.body, heightCm: "172" } },
    }));

    render(<OnboardingFlow initial={0} initialSettings={profile()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    });

    expect(signOutMocks.signOutNotice).toHaveBeenCalledWith("user-onboarding-1");
    expect(signOutMocks.signOutHere).toHaveBeenCalledWith(signOutMocks.auth, "user-onboarding-1");
    expect(readLegacyDraft(handle, fresh)?.body.heightCm).toBe("172");
    expect(readLegacyDraft({ userId: "user-other", epoch: handle.epoch + 1 }, fresh)).toBeNull();
  });

  it("shows the unsent-work notice and requires a second tap before signing out, matching Settings", async () => {
    signOutMocks.signOutNotice.mockResolvedValueOnce(
      "1 change is not synced yet. It stays on this phone and sends when you sign in again.",
    );

    render(<ConversationalOnboarding />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    });

    expect(signOutMocks.signOutHere).not.toHaveBeenCalled();
    const notice = screen.getByText(/1 change is not synced yet/);
    expect(notice.getAttribute("role")).toBe("status");
    const armed = screen.getByRole("button", { name: "Sign out anyway" });
    expect(armed.getAttribute("data-armed")).toBe("true");

    await act(async () => {
      fireEvent.click(armed);
    });
    expect(signOutMocks.signOutHere).toHaveBeenCalledWith(signOutMocks.auth, "user-onboarding-1");
  });

  it("runs once for a double tap", async () => {
    let answer: (text: string | null) => void = () => undefined;
    signOutMocks.signOutNotice.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<OnboardingFlow initial={0} initialSettings={profile()} />);
    const signOut = screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement;
    fireEvent.click(signOut);
    fireEvent.click(signOut);
    expect(signOut.disabled).toBe(true);
    await waitFor(() => expect(signOutMocks.signOutNotice).toHaveBeenCalled());
    await act(async () => { answer(null); });
    expect(signOutMocks.signOutNotice).toHaveBeenCalledTimes(1);
    expect(signOutMocks.signOutHere).toHaveBeenCalledTimes(1);
  });

  it("says so and stays usable when the unsent-work check fails", async () => {
    signOutMocks.signOutNotice.mockRejectedValueOnce(new Error("storage closed"));
    render(<OnboardingFlow initial={0} initialSettings={profile()} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(await screen.findByText(/Sign out did not finish/)).toBeTruthy();
    expect(signOutMocks.signOutHere).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Sign out anyway" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
