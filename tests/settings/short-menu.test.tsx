// @vitest-environment jsdom
/** The short Settings menu: what a closed row says, the person's own numbers, one profile flow, and a refused save. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/settings/page";
import type { SyncStatusState } from "@/components/SyncStatus";
import BodyFatSourceField from "@/components/BodyFatSourceField";
import NoticeTurn, { SheetOpen } from "@/components/settings/NoticeTurn";
import OwnNumbers from "@/components/settings/OwnNumbers";
import { accountLine, connectionsLine, mealsLine, targetsLine } from "@/components/settings/row-copy";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import type { DailyFetch } from "@/lib/health-client";
import { defaultSettings } from "@/lib/store";
import { finishedSettings, loadedSettings } from "@/tests/helpers/settings-page";

const controller = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => controller.state }));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: ({ offerDevice, onFinished }: { offerDevice: boolean; onFinished: () => void }) =>
    <div role="dialog" aria-label={`Your profile, ${offerDevice ? "with" : "without"} a second dialog`}><button onClick={onFinished}>Done</button></div>,
}));
const asked = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/components/settings/use-reminders", () => ({ useReminders: () => asked }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }));
const day = (kcal: number) => ({ kcal, protein: 150, carbs: 200, fat: 70 });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("what a closed row says", () => {
  it("targets: the numbers, or why there are none", () => {
    expect(targetsLine("ready", day(2310), day(1980))).toBe("2,310 kcal training, 1,980 kcal rest");
    expect(targetsLine("ready", day(2000), day(2000))).toBe("2,000 kcal a day");
    expect([targetsLine("loading", null, null), targetsLine("failed", null, null), targetsLine("needs_profile", null, null)])
      .toEqual(["Loading your targets…", "Couldn’t load your targets", "Finish your profile to get your targets"]);
  });
  it("meals: how many, and when the first one is", () => {
    const at = (shiftMinutes: number) => mealsLine({ ...defaultSettings(), mealsPerDay: 3, shiftMinutes });
    expect([at(0), at(120), at(-45)]).toEqual(["3 meals a day, first at 8:00 am", "3 meals a day, first at 10:00 am", "3 meals a day, first at 7:15 am"]);
  });
  it("connections: what is linked, and a link that stopped", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const source = (kind: string, last: string | null, revoked = false) => ({ id: kind, kind, device_label: kind, last_received_at: last, revoked });
    const line = (...sources: ReturnType<typeof source>[]) => connectionsLine({ response: { days: [], sources }, fetchedAt: null, offline: false, disabled: false } as unknown as DailyFetch, now);
    const [fresh, old] = ["2026-12-20T11:00:00.000Z", "2026-11-01T11:00:00.000Z"], none = "Apple Health and Oura are not linked";
    expect([line(), line(source("oura", fresh, true))]).toEqual([none, none]);
    expect([line(source("oura", fresh)), line(source("health_auto_export", fresh), source("oura", fresh)), line(source("health_auto_export", old))])
      .toEqual(["Oura linked", "Apple Health and Oura linked", "Apple Health needs attention"]);
    // A code was made and nothing has arrived: that is not a link yet.
    expect([line(source("health_auto_export", null)), line(source("health_auto_export", null), source("oura", fresh))])
      .toEqual(["Apple Health setup not finished", "Oura linked, Apple Health setup not finished"]);
  });
  it("connections: that it is still checking, could not check, or has only the AI apps", () => {
    const without = (over: Partial<DailyFetch>) => connectionsLine({ response: null, fetchedAt: null, offline: false, disabled: false, ...over });
    expect([connectionsLine(null), without({ offline: true }), without({ disabled: true })]).toEqual(["Checking…", "Couldn’t check your connections", "Other AI apps"]);
  });
  it("account: the email, or what is wrong with the sync", () => {
    const at = (over: Partial<SyncStatusState>) => accountLine({ email: "a@example.test", pending: 0, lastSync: null, error: null, syncing: false, loaded: true, ...over });
    expect([at({}), at({ loaded: false }), at({ email: null }), at({ pending: 1 }), at({ pending: 3, held: 12 }), at({ pending: 3, error: "pull failed with 401" }), at({ held: 12 })])
      .toEqual(["a@example.test", "Checking…", "Signed out", "1 change waiting to send", "3 changes waiting to send", "Sign in again to sync",
        "12 changes from before the update are held on this phone."]);
  });
});

describe("numbers of your own", () => {
  const numbers = () => [
    { label: "Training day", value: 2400, step: 50, unit: "kcal", caption: "Pinned by you.", onChange: vi.fn() },
    { label: "Rest day", value: 2000, step: 50, unit: "kcal", caption: null, onChange: vi.fn() },
    { label: "Protein", value: 150, step: 5, unit: "g", caption: null, onChange: vi.fn() }];
  const toggle = () => button(/^Set your own numbers/);
  it("stays closed for a person on the plan, with no way to reset", () => {
    render(<OwnNumbers numbers={numbers()} saving={false} pinned={false} onByMacro={null} onReset={vi.fn()} />);
    expect([toggle().getAttribute("aria-expanded"), screen.queryByRole("button", { name: "Reset to your plan" })]).toEqual(["false", null]);
    fireEvent.click(toggle()); expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect((button("Set grams or percent") as HTMLButtonElement).disabled).toBe(true);
  });
  it("says that it is saving in a place that a screen reader reads out", () => {
    render(<OwnNumbers numbers={numbers()} saving pinned onByMacro={null} onReset={vi.fn()} />);
    const status = screen.getByRole("status"); expect([status.textContent, status.closest("button")]).toEqual(["Saving your numbers…", null]);
  });
  it("steps each number by its own amount, and only that number", () => {
    const list = numbers();
    render(<OwnNumbers numbers={list} saving={false} pinned onByMacro={vi.fn()} onReset={vi.fn()} />);
    expect([toggle().getAttribute("aria-expanded"), toggle().textContent]).toEqual(["true", expect.stringContaining("In use")]);
    for (const name of ["Increase Training day", "Decrease Training day", "Increase Rest day", "Decrease Protein"]) fireEvent.click(button(name));
    expect(list.map((n) => n.onChange.mock.calls.flat())).toEqual([[2450, 2350], [2050], [145]]);
  });
  it("asks before a reset, over the page and not inside the card", () => {
    const onReset = vi.fn(), { container } = render(<OwnNumbers numbers={numbers()} saving={false} pinned onByMacro={vi.fn()} onReset={onReset} />);
    fireEvent.click(button("Reset to your plan"));
    const asked = screen.getByRole("dialog"); expect([container.contains(asked), onReset.mock.calls.length]).toEqual([false, 0]);
    fireEvent.click(within(asked).getByRole("button", { name: "Reset targets" }));
    expect([onReset.mock.calls.length, screen.queryByRole("dialog")]).toEqual([1, null]);
  });
  it("after a reset puts the focus on the row, because the button is gone, and says what happened", () => {
    const own = (pinned: boolean) => <OwnNumbers numbers={numbers()} saving={false} pinned={pinned} onByMacro={vi.fn()} onReset={vi.fn()} />;
    const { rerender } = render(own(true));
    fireEvent.click(button("Reset to your plan")); fireEvent.click(button("Reset targets"));
    expect(screen.getByRole("status").textContent).toBe("");
    rerender(own(false));
    expect([document.activeElement, screen.queryByRole("button", { name: "Reset to your plan" })]).toEqual([toggle(), null]);
    expect(screen.getByRole("status").textContent).toBe("Your plan sets your numbers again.");
    rerender(own(true)); expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("one notice at a time", () => {
  const notice = (message: string | null, onDismiss = () => {}) => <NoticeTurn message={message}>
    <ActionFeedbackToast notice={message ? { tone: "error", message } : null} onDismiss={onDismiss} /></NoticeTurn>;
  const shown = () => screen.queryAllByRole("alert").map((a) => a.textContent);
  it("draws the newest, then the older one that nobody closed, and none over an open sheet", () => {
    const all = (days: string | null, calories: string | null, sheet = false) => <SheetOpen value={sheet}>{notice(days)}{notice(calories)}</SheetOpen>;
    const { rerender, container } = render(all("Days failed", null)); expect(shown()).toEqual(["Days failed"]);
    rerender(all("Days failed", "Calories failed")); expect([shown(), container.textContent]).toEqual([["Calories failed"], ""]);
    rerender(all("Days failed", "Calories failed", true)); expect(shown()).toEqual([]);
    rerender(all("Days failed", null)); expect(shown()).toEqual(["Days failed"]);
    rerender(all(null, null)); expect(shown()).toEqual([]);
  });
});

describe("the page", () => {
  const open = async (over: object) => { controller.state = { ...loadedSettings(), ...over }; await act(async () => { render(<SettingsPage />); }); };
  const READY = { settings: finishedSettings(), targetsStatus: "ready", trainingResolved: day(2310), restResolved: day(1980) };
  it("asks to finish the profile while there are no targets or an answer is missing, and never puts a second dialog over the first", async () => {
    await open(READY); expect(screen.queryByRole("button", { name: "Finish your profile" })).toBeNull(); cleanup();
    await open({ ...READY, settings: { ...finishedSettings(), activityLevel: null } }); expect(button("Finish your profile")).toBeTruthy(); cleanup();
    await open({}); fireEvent.click(button("Finish your profile"));
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Your profile, without a second dialog"]);
    fireEvent.click(button("Done")); expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("asks for a scan date in the form itself, with no date dialog over it", () => {
    const onChange = vi.fn();
    render(<BodyFatSourceField source="dexa" measuredOn={null} onChange={onChange} fieldClass="well" labelClassName="" captionClassName="" />);
    const date = screen.getByLabelText("Scan date") as HTMLInputElement; expect([date.type, date.max !== ""]).toEqual(["date", true]);
    fireEvent.change(date, { target: { value: "2026-09-03" } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-03" });
    // A typed date gets past the limit of the box, and a scan to come cannot count.
    fireEvent.change(date, { target: { value: "2099-01-01" } });
    expect(onChange).toHaveBeenLastCalledWith({ bodyFatSource: "dexa", bodyFatMeasuredOn: null });
  });
  it("keeps a closed row empty until its first opening, then keeps what it holds", async () => {
    await open(READY); expect(screen.queryByText("Training days")).toBeNull();
    fireEvent.click(button(/^Body & targets/)); expect(screen.getByText("Training days")).toBeTruthy();
    fireEvent.click(button(/^Body & targets/)); expect(screen.getByText("Training days")).toBeTruthy();
  });
  it("has the way to the reminders as its last line, so no other line moves when the server has answered", async () => {
    asked.answer = { key: "k", reminders: [] };
    try { await open(READY); const link = screen.getByRole("link", { name: /^Reminders/ });
      expect([link.getAttribute("href"), button(/^Account/).compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING, link.closest("section[id]")]).toEqual(["/settings/reminders", 4, null]);
    } finally { asked.answer = null; }
  });
  it("keeps the way back to the plan while the targets cannot be loaded", async () => {
    await open({ ...READY, targetsStatus: "failed", trainingResolved: null, restResolved: null, anyPinned: true });
    fireEvent.click(button(/^Body & targets/)); expect(button("Reset to your plan")).toBeTruthy();
  });
  it("sends new meal times to the iPhone from a closed row", async () => {
    const getMealReminders = vi.fn(), native = { getMealReminders, setMealReminders: vi.fn(), clearMealReminders: vi.fn() };
    window.jadasNative = native as unknown as typeof window.jadasNative;
    try { await open(READY); expect([getMealReminders.mock.calls.length, button(/^Meals/).getAttribute("aria-expanded")]).toEqual([1, "false"]); }
    finally { delete window.jadasNative; }
  });
  it("says a refused save over the page, until it is dismissed", async () => {
    const clearSaveError = vi.fn();
    await open({ ...READY, saveError: "Couldn't save your targets", clearSaveError });
    expect(screen.getByRole("alert").textContent).toContain("Couldn't save your targets");
    fireEvent.click(button("Dismiss notification")); expect(clearSaveError).toHaveBeenCalledTimes(1);
  });
});
