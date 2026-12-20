// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultSettings } from "@/lib/store";
import OnboardingErrorBoundary from "./OnboardingErrorBoundary";
import { saveOnboardingDraft } from "./v2/draft-store";
import { ACCOUNT_A, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const accountSettings = vi.hoisted(() => ({ loadOnboardingSettings: vi.fn() }));
vi.mock("@/lib/profile/onboarding-client", () => ({ loadOnboardingSettings: () => accountSettings.loadOnboardingSettings() }));
const flowProps = vi.hoisted(() => ({ last: null as { initial?: number; initialSettings?: unknown } | null }));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: (props: { initial?: number; initialSettings?: unknown }) => {
    flowProps.last = props; return <div data-testid="legacy-form">legacy form</div>;
  },
}));
const Bomb = (): never => { throw new Error("chat path crashed"); };
const renderBomb = async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try { render(<OnboardingErrorBoundary><Bomb /></OnboardingErrorBoundary>); await waitFor(() => tid("legacy-form")); }
  finally { spy.mockRestore(); }
};
const resetIdb = () => { (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); };
beforeEach(() => {
  resetIdb(); bindAccount(ACCOUNT_A);
  accountSettings.loadOnboardingSettings.mockReset().mockResolvedValue({ ...defaultSettings(), mealsPerDay: 5 });
});
afterEach(() => { cleanup(); flowProps.last = null; unbindAccount(); });

describe("OnboardingErrorBoundary", () => {
  it("passes healthy children through; falls back to legacy step 0, draft+settings, or bare defaults", async () => {
    render(<OnboardingErrorBoundary><p>chat shell</p></OnboardingErrorBoundary>);
    screen.getByText("chat shell"); cleanup();
    await saveOnboardingDraft({ beat: "safety", settings: { goal: "recomp", heightCm: 170 } });
    await renderBomb();
    expect(flowProps.last?.initial).toBe(0);
    expect(flowProps.last?.initialSettings).toMatchObject({ goal: "recomp", heightCm: 170, mealsPerDay: 5 });
    cleanup(); resetIdb(); accountSettings.loadOnboardingSettings.mockRejectedValueOnce(new Error("offline"));
    await renderBomb();
    expect({ ...(flowProps.last?.initialSettings as object), updatedAt: undefined })
      .toEqual({ ...defaultSettings(), updatedAt: undefined });
  });
});
