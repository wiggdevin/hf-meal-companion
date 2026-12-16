// @vitest-environment jsdom
/**
 * Loop [040] accessibility repair regression guards:
 * 1. Confirmed WCAG 2.2 AA & Apple HIG >= 44 px touch targets on:
 *    - DayCard Calendar / Overview segmented tabs
 *    - LiquidDynamicCard "Turn on daily adjustments" (.btn-primary.btn-sm)
 *    - Settings controls: "Add to Calendar", "Sync now", "Send feedback", "Sign out" (.btn-secondary.btn-sm)
 *    - Sign-in controls: "Use a password instead", "New here? Create an account" (.btn-ghost.btn-sm)
 *    - Standalone Privacy links ("Read the privacy page", "Back to ...")
 * 2. Second-pass focus, landmark heading, ARIA role, and label association fixes across
 *    settings, sign-in, privacy, DayCard, and body components.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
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
import { installAppStyles, px } from "@/tests/helpers/app-styles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate: _n, ...dom } = rest;
    return <a href={href} {...dom}>{children}</a>;
  },
}));

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) } }),
  callbackRedirectUrl: () => "http://localhost/auth/callback",
  safePath: (path: string | null) => path ?? "/",
}));

vi.mock("@/app/sign-in/password", () => ({
  signInWithPassword: vi.fn().mockResolvedValue("Invalid email or password."),
}));

vi.mock("@/lib/water-client", () => ({
  readWaterSettings: vi.fn().mockResolvedValue({ stored: {}, prefs: {}, profileWeightKg: null }),
  setWaterPrefs: vi.fn().mockResolvedValue({}),
  setGoal: vi.fn().mockResolvedValue(8),
}));

vi.mock("@/lib/profile/taste-enabled-client", () => ({
  readTasteChipsEnabled: vi.fn().mockResolvedValue("disabled"),
}));

const ROOT = process.cwd();

const DYNAMIC_PREVIEW: LiquidDynamicResult = {
  version: "liquid-1.0.0",
  date: "2026-12-16",
  status: "off",
  mode: "balanced",
  baseline: { kcal: 2000, protein: 150, carbs: 200, fat: 65 },
  dynamic: null,
  delta: null,
  band: null,
  preview: {
    dynamic: { kcal: 2150, protein: 150, carbs: 235, fat: 65 },
    delta: { kcal: 150, protein: 0, carbs: 35, fat: 0 },
    band: { low: 2050, high: 2250 },
  },
  recoveryState: "steady",
  dominantModality: "strength",
  exercise: { sessions: 1, minutes: 45, addedKcal: 150, loadKcal: 300, expectedKcal: 0 },
  week: {
    days: [{ date: "2026-12-15", targetKcal: 2000, intakeKcal: 1950 }],
    rollKcal: 0,
    loggedDays: 1,
  },
  drivers: [],
  summary: "Preview of today's dynamic adjustment.",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** jsdom's CSSOM ignores `@layer` blocks; unwrap `@layer <name> { ... }` so cascade rules resolve. */
function unwrapLayers(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const match = css.slice(i).match(/^@layer\s+[^{]+\{/);
    if (!match) {
      out += css[i++];
      continue;
    }
    i += match[0].length;
    let depth = 1;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") depth -= 1;
      i += 1;
    }
    out += css.slice(start, i - 1);
  }
  return out;
}

describe("Loop [040]: >= 44 px touch targets on confirmed controls", () => {
  it("keeps .btn-sm controls on /train, /settings, and /sign-in at >= 44 px min-height", () => {
    const removeStyles = installAppStyles();
    const layerStyle = document.createElement("style");
    layerStyle.textContent = unwrapLayers(readFileSync(join(ROOT, "app/globals.css"), "utf8").replace(/@import[^;]+;/g, ""));
    document.head.append(layerStyle);
    try {
      render(
        <>
          <LiquidDynamicCard
            result={DYNAMIC_PREVIEW}
            status="ready"
            offline={false}
            fetchedAt={null}
            preferences={{ enabled: false, mode: "balanced", weeklyRebalance: true }}
            saving={false}
            onChange={vi.fn()}
            onRetry={vi.fn()}
          />
          <ScheduleSection shiftMinutes={0} slotTimes={{}} onShiftChange={vi.fn()} onSlotTimeChange={vi.fn()} />
          <SyncCard
            state={{ email: "user@example.com", pending: 0, lastSync: null, error: null, syncing: false, loaded: true }}
            onSync={vi.fn()}
          />
          <FeedbackCard />
          <SignOutCard />
          <SignInPage />
        </>,
      );

      const controls: HTMLElement[] = [
        screen.getByRole("switch", { name: "Turn on daily adjustments" }),
        screen.getByRole("button", { name: "Add to Calendar" }),
        screen.getByRole("button", { name: "Sync now" }),
        screen.getByRole("button", { name: "Send feedback" }),
        screen.getByRole("button", { name: "Sign out" }),
        screen.getByRole("button", { name: "Use a password instead" }),
        screen.getByRole("button", { name: "New here? Create an account" }),
      ];

      for (const control of controls) {
        expect(control.className, `${control.textContent} classes`).toContain("btn-sm");
        const style = getComputedStyle(control);
        expect(px(style.minHeight), `${control.textContent} min-height`).toBeGreaterThanOrEqual(44);
        expect(px(style.minWidth), `${control.textContent} min-width`).toBeGreaterThanOrEqual(44);
      }
    } finally {
      layerStyle.remove();
      removeStyles();
    }
  });

  it("keeps DayCard Calendar/Overview tabs at 44 px height with an unclipped focus ring", () => {
    const dayCardCss = readFileSync(join(ROOT, "components/today/DayCard.module.css"), "utf8");
    expect(dayCardCss).toMatch(/\.segment\s*\{[\s\S]*?min-height:\s*44px;\s*height:\s*44px;/);
    expect(dayCardCss).toMatch(/\.segment:focus-visible\s*\{[\s\S]*?outline-offset:\s*-2px;/);
  });

  it("keeps standalone privacy links at >= 44 px height", () => {
    render(
      <>
        <ProcessorsSection />
        <PrivacyNotice deletionEnabled={false} />
      </>,
    );
    expect(screen.getByRole("link", { name: "Read the privacy page" }).className).toContain("min-h-11");
    expect(screen.getByRole("link", { name: /Back to /i }).className).toContain("min-h-11");
  });
});

describe("Loop [040]: landmarks, headings, ARIA roles, labels, and focus rings", () => {
  it("nests body card logger headings as h3 under h2 sections and exposes week strip role", () => {
    render(
      <>
        <LiquidDynamicCard
          result={DYNAMIC_PREVIEW}
          status="ready"
          offline={false}
          fetchedAt={null}
          preferences={{ enabled: false, mode: "balanced", weeklyRebalance: true }}
          saving={false}
          onChange={vi.fn()}
          onRetry={vi.fn()}
        />
        <ExerciseSection workouts={[]} offline={false} loading={false}
          onLog={async () => true} onDelete={async () => true} onRpe={async () => true} />
        <SleepRecoveryCard nights={[]} today="2026-12-16" recovery="unknown" offline={false} loading={false}
          onLog={async () => true} />
      </>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Exercise" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Log a session" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Sleep & recovery" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Log last night" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Last seven days, eaten against plan" })).toBeTruthy();
  });

  it("exposes valid ARIA roles and label associations across Settings controls", async () => {
    const settings = defaultSettings();
    render(
      <>
        <AppProfileCard settings={settings} setup={false} training={null} rest={null} />
        <WaterSection settings={settings} />
        <CuisinesSection settings={settings} />
        <ProteinLockCard proteinLocked proteinG={150} proteinCaption={null}
          onToggleLock={vi.fn()} onProteinChange={vi.fn()} />
        <AgentConnectorSheet onClose={vi.fn()} onSave={vi.fn().mockResolvedValue(undefined)} />
      </>,
    );

    expect(screen.getByRole("img", { name: "Profile setup needed" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Water unit" })).toBeTruthy();
    expect(await screen.findByRole("group", { name: "Water goal" })).toBeTruthy();

    const country = screen.getByLabelText("Country");
    expect(country.getAttribute("role")).toBe("combobox");
    expect(country.id).toBe("settings-country");

    const agent = screen.getByLabelText("Agent");
    expect(agent.getAttribute("role")).toBe("combobox");
    expect(agent.id).toBe("agent-kind");

    const connection = screen.getByLabelText("Connection");
    expect(connection.getAttribute("role")).toBe("combobox");
    expect(connection.id).toBe("agent-transport");

    const proteinSwitch = screen.getByRole("switch", { name: "Unlock protein target" });
    expect(proteinSwitch.getAttribute("aria-checked")).toBe("false");
  });

  it("associates sign-in error alerts with their inputs via aria-invalid and aria-describedby", async () => {
    render(
      <>
        <PasswordSignInForm email="a@example.com" setEmail={vi.fn()} onSignedIn={vi.fn()} onUseLink={vi.fn()} />
        <SignInCodeForm startOpen onVerify={async () => "Bad code"} />
      </>,
    );

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
    });
    const passwordInput = screen.getByLabelText("Password");
    expect(passwordInput.getAttribute("aria-invalid")).toBe("true");
    expect(passwordInput.getAttribute("aria-describedby")).toBe("password-sign-in-error");
    expect(document.getElementById("password-sign-in-error")?.getAttribute("role")).toBe("alert");

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Use the code" }).closest("form")!);
    });
    const otpInput = screen.getByLabelText("Code from the email");
    expect(otpInput.getAttribute("aria-invalid")).toBe("true");
    expect(otpInput.getAttribute("aria-describedby")).toBe("sign-in-code-error");
    expect(document.getElementById("sign-in-code-error")?.getAttribute("role")).toBe("alert");
  });

  it("keeps a 2 px high-contrast :focus-visible ring on GlassSelect triggers", () => {
    const css = readFileSync(join(ROOT, "components/ui/GlassSelect.module.css"), "utf8");
    expect(css).toMatch(/\.trigger:focus-visible\s*\{[\s\S]*?box-shadow:\s*0 0 0 2px rgb\(var\(--primary-rgb\) \/ 0\.8\);/);
  });
});
