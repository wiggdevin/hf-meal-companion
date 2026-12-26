/** Render spec for Settings cards: targets, health connections, protein lock, schedule, export, sources sheet, and shells. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import SettingsPage from "@/app/settings/page";
import type { useSettingsController } from "@/components/settings/use-settings-controller";
import Card from "@/components/settings/Card";
import DataAccountSection from "@/components/settings/DataAccountSection";
import { exportHref } from "@/lib/export-client";
import ExportCard from "@/components/ExportCard";
import Section from "@/components/settings/Section";
import HealthConnectionsSection, { healthConnectionStatus } from "@/components/settings/HealthConnectionsSection";
import ProteinLockCard from "@/components/settings/ProteinLockCard";
import ScheduleSection from "@/components/settings/ScheduleSection";
import TargetsSection from "@/components/settings/TargetsSection";
import { CopyTokenButton, HealthSourceRecipes, healthSourceLabel } from "@/components/HealthSourcesSheet";
import { defaultSettings } from "@/lib/store";
import type { DailyHealthResponse } from "@/lib/health/contract";
import type { Settings } from "@/lib/types";
import { has, noop } from "./_kit";

const RESPONSE = { days: [], sources: [] } as unknown as DailyHealthResponse;
const OURA = { id: "s1", kind: "oura", device_label: "Oura Ring", last_received_at: "2026-09-20T06:00:00.000Z", revoked: false };
const MACROS = { kcal: 2_200, protein: 135, carbs: 230, fat: 80 };
type ControllerState = NonNullable<ReturnType<typeof useSettingsController>>;
const controller = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => controller.state }));

function settingsPage(over: Partial<ControllerState> = {}): string {
  controller.state = {
    store: { version: 1, firstOpenedAt: "2026-09-01", settings: defaultSettings(), days: {}, foods: {} },
    settings: defaultSettings(), daily: null, targets: null, targetsLoadFailed: false,
    targetsStatus: "needs_profile", targetSaving: false, targetsPending: false,
    shownTrainingKcal: null, shownRestKcal: null, shownProteinG: null, retryTargets: noop,
    targetSheetOpen: false, saveError: null, floors: null, trainingResolved: null, restResolved: null,
    trainingCaption: null, restCaption: null, proteinCaption: null, trainingAlert: null, restAlert: null,
    anyPinned: false, canOpenTargets: false, targetInitial: null, bodySheetOpen: false,
    setBodySheetOpen: noop, loadSources: noop, writeProfile: noop, setTrainingKcal: noop, setRestKcal: noop,
    setProteinG: noop, toggleProteinLock: noop, resetTargets: noop, setShiftMinutes: noop, setSlotTime: noop,
    openTargetSheet: noop, closeTargetSheet: noop, saveTargets: noop, ...over,
  } as unknown as ControllerState;
  return html(<SettingsPage />);
}
const targets = (s: Partial<Settings>) => html(<TargetsSection settings={{ ...defaultSettings(), ...s }} onProfileChange={noop}><p>targets</p></TargetsSection>);
const lock = (proteinLocked: boolean) => html(<ProteinLockCard proteinLocked={proteinLocked} proteinG={135} proteinCaption={null} onToggleLock={noop} onProteinChange={noop} />);
const schedule = (shiftMinutes: number, slotTimes: Record<string, string> = {}, timeZone?: string | null) =>
  html(<ScheduleSection shiftMinutes={shiftMinutes} slotTimes={slotTimes} timeZone={timeZone} onShiftChange={noop} onSlotTimeChange={noop} />);
const conn = (daily: Parameters<typeof HealthConnectionsSection>[0]["daily"]) => html(<HealthConnectionsSection daily={daily} onManage={noop} />);
const recipes = (busy: boolean, online: boolean) => html(<HealthSourceRecipes shortcutUrl={null} busy={busy} online={online} onIssue={noop} />);

describe("Settings targets, TargetsSection, HealthConnectionsSection, and ProteinLockCard", () => {
  it("covers targets unset, needs profile, loading, failed, ready, and no /onboarding link", () => {
    has(targets({}), ['href="/settings/agent#goal"', "Not chosen yet", "Not set"]);
    has(targets({ goal: "lose_fat", activityLevel: "moderate" }),
      [/href="\/settings\/agent#goal"[\s\S]*Lose fat/, /role="combobox" aria-label="Activity level"[^>]*>\s*<span[^>]*>Moderate<\/span>/]);
    has(settingsPage(), ["Finish your profile", "Add your details to get daily targets.", "Finish profile"], [/Your daily targets|Advanced targets|href="\/onboarding"/]);
    has(settingsPage({ targetsStatus: "loading" }), ["Loading your targets…"], ["Finish your profile"]);
    has(settingsPage({ targetsStatus: "failed", targetsLoadFailed: true }), ["Couldn’t load your targets", "Try again"], ["Finish your profile"]);
    has(settingsPage({ trainingResolved: MACROS, restResolved: { ...MACROS, kcal: 1_800 } }), ["Your daily targets", "Advanced targets"], ["Finish your profile"]);
  });
  it("covers health connections checking, error, not available, not linked, linked, and /train link", () => {
    has(conn(null), ["Checking…"]);
    has(conn({ response: null, fetchedAt: null, offline: true, disabled: false }), ["Couldn’t check · try again online"]);
    has(conn({ response: null, fetchedAt: null, offline: false, disabled: true }), ["Not available yet"], ["Checking…"]);
    has(conn({ response: RESPONSE, fetchedAt: null, offline: false, disabled: false }), ['href="/train"']);
    expect(healthConnectionStatus("oura", [], true)).toBe("Not available yet");
    expect(healthConnectionStatus("oura", [], false)).toBe("Not linked");
    expect(healthConnectionStatus("oura", [OURA], false)).toContain("Linked · last sync");
    expect(healthConnectionStatus("oura", [{ ...OURA, last_received_at: null }], false)).toBe("Linked · waiting for first sync");
    expect(healthConnectionStatus("oura", [{ ...OURA, revoked: true }], false)).toBe("Not linked");
  });
  it("covers ProteinLockCard locked and unlocked", () => {
    has(lock(true), ["Locked — based on your body weight, not your calories.", "Unlock", /<button[^>]*\sdisabled(="")?[\s>]/]);
    has(lock(false), ["Unlocked", "Unlock it only when you mean to set a manual target.", "Lock"]);
  });
});

describe("ScheduleSection, ExportCard, HealthSourcesSheet, and shared Settings shells", () => {
  it("covers on schedule, shifted, slot override cleared, calendar share, and ExportCard default range", () => {
    has(schedule(0), ["On schedule", "Add to Calendar"], ["Reset to on schedule"]);
    has(schedule(30), ["30 minutes later", "Reset to on schedule"]);
    has(schedule(0, { "meal-1": "12:30" }), ['aria-label="Clear Meal 1 override"'], ['aria-label="Clear Meal 2 override"']);
    has(readFileSync(new URL("../../components/settings/ScheduleSection.tsx", import.meta.url), "utf8"),
      ["const ICS_CALENDAR_NAME = APP_CALENDAR_NAME;", "title: ICS_CALENDAR_NAME"]);
    has(html(<ExportCard />), ["Leave the dates empty for the whole log.", "Download meals CSV", "Download daily progress CSV"]);
    expect([exportHref("meals", "", ""), exportHref("progress", "", "")]).toEqual([expect.stringContaining("kind=meals"), expect.stringContaining("kind=progress")]);
  });
  it.each([["America/Denver", "America/Denver"], [null, "No time zone saved yet"], [undefined, "Not loaded yet"]])(
    "with %s reads time zone saved, no time zone saved or time zone not loaded", (tz, words) => { has(schedule(0, {}, tz), [`>${words}</span>`]); });
  it("covers HealthSourcesSheet offline, busy, revoked, and Card glass shell, Section titled group, DataAccountSection one card", () => {
    has(recipes(false, false), [/<button[^>]*\sdisabled(="")?[\s>]/]);
    has(recipes(false, true), [], [/<button[^>]*\sdisabled(="")?[\s>]/]);
    has(recipes(true, true), [/<button[^>]*\sdisabled(="")?[\s>]/]);
    has(healthSourceLabel({ ...OURA, revoked: true }), ["· revoked"]);
    has(healthSourceLabel(OURA), [], ["revoked"]);
    has(html(<Card><p>inside</p></Card>), ["inside", "surface"]);
    has(html(<Section title="Schedule"><p>rows</p></Section>), ['aria-label="Schedule"', "rows"]);
    const account = html(<DataAccountSection><p>export</p><p>sync</p><p>sign out</p></DataAccountSection>);
    has(account, ['aria-label="Data &amp; account"', /class="surface[^"]*divide-y divide-hairline/]);
    expect(account.match(/class="shell"/g)).toHaveLength(1);
  });
  it.each([["idle", "Copy"], ["copied", "Copied"], ["error", "Couldn't copy — select and copy manually"]] as const)(
    "labels copy button %s (copied / copy error)", (status, label) => { has(html(<CopyTokenButton status={status} onCopy={noop} />), [label.replace("'", "&#x27;")]); });
});
