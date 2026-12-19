// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SignInPage from "@/app/sign-in/page";
import { PasswordSignInForm } from "@/components/PasswordSignInForm";
import { SignInCodeForm } from "@/components/SignInCodeForm";
import { SyncCard } from "@/components/SyncStatus";
import ExerciseSection from "@/components/body/ExerciseSection";
import LiquidDynamicCard from "@/components/body/LiquidDynamicCard";
import SleepRecoveryCard from "@/components/body/SleepRecoveryCard";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import AgentConnectorSheet from "@/components/settings/AgentConnectorSheet";
import AppProfileCard from "@/components/settings/AppProfileCard";
import CuisinesSection from "@/components/settings/CuisinesSection";
import FeedbackCard from "@/components/settings/FeedbackCard";
import ProcessorsSection from "@/components/settings/ProcessorsSection";
import ProteinLockCard from "@/components/settings/ProteinLockCard";
import ScheduleSection from "@/components/settings/ScheduleSection";
import SignOutCard from "@/components/settings/SignOutCard";
import WaterSection from "@/components/settings/WaterSection";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import { defaultSettings } from "@/lib/store";
import { assertMinTarget, btn, expectAttrs, expectClasses, hasHeading, hasRole, readRepo, withAppStyles } from "./_harness";

vi.mock("next/navigation", async () => (await import("./_mocks")).mockNavigation());
vi.mock("next/link", async () => ({ default: (await import("./_mocks")).MockLink }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) } }),
  callbackRedirectUrl: () => "http://localhost/auth/callback", safePath: (path: string | null) => path ?? "/",
}));
vi.mock("@/app/sign-in/password", () => ({ signInWithPassword: vi.fn().mockResolvedValue("Invalid email or password.") }));
vi.mock("@/lib/water-client", () => ({
  readWaterSettings: vi.fn().mockResolvedValue({ stored: {}, prefs: {}, profileWeightKg: null }),
  setWaterPrefs: vi.fn().mockResolvedValue({}), setGoal: vi.fn().mockResolvedValue(8),
}));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: vi.fn().mockResolvedValue("disabled") }));

const DYNAMIC_PREVIEW: LiquidDynamicResult = {
  version: "liquid-1.0.0", date: "2026-12-16", status: "off", mode: "balanced",
  baseline: { kcal: 2000, protein: 150, carbs: 200, fat: 65 }, dynamic: null, delta: null, band: null,
  preview: { dynamic: { kcal: 2150, protein: 150, carbs: 235, fat: 65 },
    delta: { kcal: 150, protein: 0, carbs: 35, fat: 0 }, band: { low: 2050, high: 2250 } },
  recoveryState: "steady", dominantModality: "strength",
  exercise: { sessions: 1, minutes: 45, addedKcal: 150, loadKcal: 300, expectedKcal: 0 },
  week: { days: [{ date: "2026-12-15", targetKcal: 2000, intakeKcal: 1950 }], rollKcal: 0, loggedDays: 1 },
  drivers: [], summary: "Preview of today's dynamic adjustment.",
};
const dynamicCard = () => <LiquidDynamicCard result={DYNAMIC_PREVIEW} status="ready" offline={false} fetchedAt={null}
  preferences={{ enabled: false, mode: "balanced", weeklyRebalance: true }} saving={false} onChange={vi.fn()} onRetry={vi.fn()} />;
/** Unwrap `@layer <name> { ... }` blocks because jsdom's CSSOM ignores them. */
function unwrapLayers(css: string): string {
  let out = "";
  for (let i = 0; i < css.length; ) {
    const match = css.slice(i).match(/^@layer\s+[^{]+\{/);
    if (!match) { out += css[i++]; continue; }
    i += match[0].length; const start = i;
    for (let depth = 1; i < css.length && depth > 0; i += 1) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    out += css.slice(start, i - 1);
  }
  return out;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Loop [040]: >= 44 px touch targets on confirmed controls", () => {
  it("keeps .btn-sm controls on /train, /settings, and /sign-in at >= 44 px min-height", () => {
    withAppStyles(() => {
      const layerStyle = document.createElement("style");
      layerStyle.textContent = unwrapLayers(readRepo("app/globals.css").replace(/@import[^;]+;/g, ""));
      document.head.append(layerStyle);
      try {
        render(<>
          {dynamicCard()}
          <ScheduleSection shiftMinutes={0} slotTimes={{}} onShiftChange={vi.fn()} onSlotTimeChange={vi.fn()} />
          <SyncCard state={{ email: "user@example.com", pending: 0, lastSync: null, error: null, syncing: false, loaded: true }}
            onSync={vi.fn()} />
          <FeedbackCard /><SignOutCard /><SignInPage />
        </>);
        const controls = [
          screen.getByRole("switch", { name: "Turn on daily adjustments" }),
          ...["Add to Calendar", "Sync now", "Send feedback", "Sign out",
            "Use a password instead", "New here? Create an account"].map(btn),
        ];
        for (const c of controls) { expectClasses(c, "btn-sm"); assertMinTarget(c, 44, true); }
      } finally { layerStyle.remove(); }
    });
  });
  it("keeps DayCard Calendar/Overview tabs at 44 px height with an unclipped focus ring", () => {
    const css = readRepo("components/today/DayCard.module.css");
    expect(css).toMatch(/\.segment\s*\{[\s\S]*?min-height:\s*44px;\s*height:\s*44px;/);
    expect(css).toMatch(/\.segment:focus-visible\s*\{[\s\S]*?outline-offset:\s*-2px;/);
  });
  it("keeps standalone privacy links at >= 44 px height", () => {
    render(<><ProcessorsSection /><PrivacyNotice deletionEnabled={false} /></>);
    expectClasses(screen.getByRole("link", { name: "Read the privacy page" }), "min-h-11");
    expectClasses(screen.getByRole("link", { name: /Back to /i }), "min-h-11");
  });
});

describe("Loop [040]: landmarks, headings, ARIA roles, labels, and focus rings", () => {
  it("nests body card logger headings as h3 under h2 sections and exposes week strip role", () => {
    render(<>
      {dynamicCard()}
      <ExerciseSection workouts={[]} offline={false} loading={false}
        onLog={async () => true} onDelete={async () => true} onRpe={async () => true} />
      <SleepRecoveryCard nights={[]} today="2026-12-16" recovery="unknown" offline={false} loading={false} onLog={async () => true} />
    </>);
    for (const [level, name] of [[2, "Exercise"], [3, "Log a session"], [2, "Sleep & recovery"], [3, "Log last night"]] as const) {
      hasHeading(level, name);
    }
    hasRole("img", "Last seven days, eaten against plan");
  });
  it("exposes valid ARIA roles and label associations across Settings controls", async () => {
    const s = defaultSettings();
    render(<>
      <AppProfileCard settings={s} setup={false} training={null} rest={null} />
      <WaterSection settings={s} /><CuisinesSection settings={s} />
      <ProteinLockCard proteinLocked proteinG={150} proteinCaption={null} onToggleLock={vi.fn()} onProteinChange={vi.fn()} />
      <AgentConnectorSheet onClose={vi.fn()} onSave={vi.fn().mockResolvedValue(undefined)} />
    </>);
    hasRole("img", "Profile setup needed"); hasRole("group", "Water unit");
    expect(await screen.findByRole("group", { name: "Water goal" })).toBeTruthy();
    for (const [label, id] of [["Country", "settings-country"], ["Agent", "agent-kind"], ["Connection", "agent-transport"]] as const) {
      const el = screen.getByLabelText(label); expectAttrs(el, { role: "combobox" }); expect(el.id).toBe(id);
    }
    expectAttrs(screen.getByRole("switch", { name: "Unlock protein target" }), { "aria-checked": "false" });
  });
  it("associates sign-in error alerts with their inputs via aria-invalid and aria-describedby", async () => {
    render(<>
      <PasswordSignInForm email="a@example.com" setEmail={vi.fn()} onSignedIn={vi.fn()} onUseLink={vi.fn()} />
      <SignInCodeForm startOpen onVerify={async () => "Bad code"} />
    </>);
    for (const [name, label, errorId] of [
      ["Sign in", "Password", "password-sign-in-error"], ["Use the code", "Code from the email", "sign-in-code-error"],
    ] as const) {
      await act(async () => { fireEvent.submit(btn(name).closest("form")!); });
      expectAttrs(screen.getByLabelText(label), { "aria-invalid": "true", "aria-describedby": errorId });
      expectAttrs(document.getElementById(errorId), { role: "alert" });
    }
  });
  it("keeps a 2 px high-contrast :focus-visible ring on GlassSelect triggers", () => {
    expect(readRepo("components/ui/GlassSelect.module.css"))
      .toMatch(/\.trigger:focus-visible\s*\{[\s\S]*?box-shadow:\s*0 0 0 2px rgb\(var\(--primary-rgb\) \/ 0\.8\);/);
  });
});
