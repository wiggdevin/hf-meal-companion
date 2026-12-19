// @vitest-environment jsdom
/** JA-008: iPhone meal reminders UI and injected native bridge script agreement. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScheduleSection from "@/components/settings/ScheduleSection";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { SlotId } from "@/lib/types";

vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: vi.fn(async () => []) }));
type Sent = { request: string; account: string; ask?: boolean; meals?: { number: number; time: string }[] };
type Answer = { ok: boolean; permission: string; zone: string; pending: number; meals: { number: number; time: string }[] };
const OFF: Answer = { ok: true, permission: "allowed", zone: "America/Denver", pending: 0, meals: [] };
const NOT_ASKED: Answer = { ...OFF, permission: "notAsked" };
const get = vi.fn<(sent: Sent) => void>();
const set = vi.fn<(sent: Sent) => void>();
const clear = vi.fn<(sent: Sent) => void>();
const emit = (detail: object) => act(() => { window.dispatchEvent(new CustomEvent("jados:meal-reminders", { detail })); });
const answer = (call: typeof set, detail: Answer) => emit({ ...detail, request: call.mock.lastCall![0].request });
const on = (meals = set.mock.lastCall![0].meals!, zone = "America/Denver"): Answer =>
  ({ ok: true, permission: "allowed", zone, pending: meals.length, meals });
const section = (slotTimes: Partial<Record<SlotId, string>> = {}) => (
  <ScheduleSection shiftMinutes={0} slotTimes={slotTimes} timeZone="America/New_York" mealsPerDay={3}
    onShiftChange={() => {}} onSlotTimeChange={() => {}} />
);
const row = () => screen.queryByRole("group", { name: "iPhone reminders" });
const hasText = (s: string) => expect(row()!.textContent).toContain(s);
const lacksText = (s: string) => expect(row()!.textContent).not.toContain(s);
const alertHas = (s: string) => expect(screen.getByRole("alert").textContent).toContain(s);
const listed = () => within(row()!).queryAllByRole("listitem").map((el) => el.textContent);
const btn = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const open = (slotTimes: Partial<Record<SlotId, string>> = {}, initial = OFF) => {
  const view = render(section(slotTimes)); answer(get, initial); return view;
};
const turnOn = () => { const view = open({ "meal-1": "07:15" }, NOT_ASKED); press("Turn on"); answer(set, on()); return view; };
afterEach(() => {
  cleanup(); unbindAccount(); delete window.jadasNative; Reflect.deleteProperty(window, "webkit");
  vi.clearAllMocks(); vi.useRealTimers();
});

describe("Settings › iPhone reminders", () => {
  beforeEach(() => {
    bindAccount("account-a");
    window.jadasNative = { isNativeIOS: true, getMealReminders: get, setMealReminders: set, clearMealReminders: clear };
  });
  it("shows nothing in a browser, in an older app build, or on the server", () => {
    expect(renderToStaticMarkup(section())).not.toContain("iPhone reminders");
    window.jadasNative = { isNativeIOS: true }; render(section()); expect(row()).toBeNull(); cleanup();
    delete window.jadasNative; render(section()); expect(row()).toBeNull(); expect(btn("Add to Calendar")).toBeTruthy();
  });
  it("only reads on open without asking permission", () => {
    render(section());
    expect(get).toHaveBeenCalledTimes(1); expect(set).not.toHaveBeenCalled(); expect(btn("Turn on")).toBeNull();
    answer(get, NOT_ASKED); expect(btn("Turn on")).toBeTruthy(); expect(set).not.toHaveBeenCalled();
  });
  it("is on only after the iPhone answers, with its times and zone", () => {
    open({ "meal-1": "07:15" }, NOT_ASKED); press("Turn on");
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.lastCall![0]).toMatchObject({ account: "account-a", ask: true });
    expect([set.mock.lastCall![0].meals!.map((m) => m.number), set.mock.lastCall![0].meals![0].time]).toEqual([[1, 2, 3], "07:15"]);
    hasText("Waiting for your iPhone"); expect(btn("Turn off")).toBeNull();
    answer(set, on([{ number: 1, time: "07:15" }, { number: 2, time: "13:05" }], "Asia/Tokyo"));
    expect(btn("Turn off")).toBeTruthy(); hasText("Asia/Tokyo"); lacksText("America/New_York");
    expect(listed()).toEqual(expect.arrayContaining(["Meal 17:15 am", "Meal 21:05 pm"])); expect(set).toHaveBeenCalledTimes(1);
  });
  it("a refused read is not shown as off; denied wins over held reminders", () => {
    open({}, { ...OFF, ok: false }); alertHas("Couldn’t check"); lacksText("Off."); expect(set).not.toHaveBeenCalled(); cleanup();
    open({}, { ...on([{ number: 1, time: "08:00" }]), permission: "denied" });
    hasText("iOS Settings"); expect(btn("Turn off")).toBeNull(); expect(set).not.toHaveBeenCalled();
  });
  it("denied explains iOS Settings, recovers once allowed, and reports remaining on denied clear", () => {
    open({}, NOT_ASKED); press("Turn on"); answer(set, { ...OFF, ok: false, permission: "denied" });
    hasText("iOS Settings"); expect(btn("Turn off")).toBeNull();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); }); answer(get, OFF);
    expect(btn("Turn on")).toBeTruthy(); lacksText("iOS Settings"); cleanup();
    turnOn(); press("Turn off"); answer(clear, { ...OFF, ok: false, permission: "denied", pending: 2 });
    hasText("2 reminders are still on this iPhone. Your iPhone does not let this app show reminders.");
    lacksText("Off."); press("Turn off"); expect(clear).toHaveBeenCalledTimes(2);
  });
  it("failed set says nothing was set and allows retry; timeout accepts a late answer", () => {
    open(); press("Turn on"); answer(set, { ...OFF, ok: false });
    alertHas("No reminders were set"); expect(btn("Turn off")).toBeNull();
    press("Turn on"); answer(set, on()); expect(screen.queryByRole("alert")).toBeNull(); expect(btn("Turn off")).toBeTruthy();
    cleanup(); set.mockClear(); vi.useFakeTimers(); open(); press("Turn on");
    act(() => { vi.advanceTimersByTime(60_000); });
    alertHas("did not answer"); lacksText("Off."); expect(btn("Turn off")).toBeNull();
    press("Turn on"); expect(set).toHaveBeenCalledTimes(2); expect(screen.queryByRole("alert")).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); }); answer(set, on());
    expect(screen.queryByRole("alert")).toBeNull(); expect(btn("Turn off")).toBeTruthy();
  });
  it("off clears only after the iPhone answers, and a refused clear can retry", () => {
    turnOn(); press("Turn off"); expect(clear).toHaveBeenCalledTimes(1); expect(btn("Turn on")).toBeNull();
    answer(clear, { ...OFF, ok: false, pending: 3 });
    alertHas("still on"); hasText("3 reminders are still on this iPhone"); lacksText("Off.");
    press("Turn off"); expect(clear).toHaveBeenCalledTimes(2); answer(clear, OFF);
    expect(btn("Turn on")).toBeTruthy(); expect(screen.queryByText("America/Denver", { exact: false })).toBeNull();
    expect(set).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["some readable", [{ number: 1, time: "09:00" }], 1, "1 reminder is still on this iPhone"],
    ["none readable", [], 2, "2 reminders are still on this iPhone"],
  ])("failed change leaving reminders (%s) offers off and try again", (_, meals, pending, words) => {
    turnOn().rerender(section({ "meal-1": "09:00" })); answer(set, { ...OFF, ok: false, meals, pending });
    alertHas("Reminders are still on"); hasText(words);
    for (const wrong of ["No reminders were set", "On, every day", "Off."]) lacksText(wrong);
    expect(listed()).toEqual(meals.map(() => "Meal 19:00 am"));
    press("Try again"); expect([set.mock.calls.length, set.mock.lastCall![0].ask]).toEqual([3, true]);
    answer(set, { ...OFF, ok: false, meals, pending }); press("Turn off"); expect(clear).toHaveBeenCalledTimes(1);
  });
  it("unreadable held reminders can still be turned off", () => {
    open({}, { ...OFF, ok: false, pending: 2 }); alertHas("still on");
    expect(listed()).toEqual([]); expect(set).not.toHaveBeenCalled(); press("Turn off"); expect(clear).toHaveBeenCalledTimes(1);
  });
  it("re-sets changed times once without re-asking, treats revert as new, and handles open/fail/off", () => {
    const view = turnOn(); view.rerender(section({ "meal-1": "07:15" })); expect(set).toHaveBeenCalledTimes(1);
    view.rerender(section({ "meal-1": "07:45" })); view.rerender(section({ "meal-1": "07:45" }));
    expect([set.mock.calls.length, set.mock.lastCall![0].ask, set.mock.lastCall![0].meals![0].time]).toEqual([2, false, "07:45"]);
    answer(set, on()); expect(set).toHaveBeenCalledTimes(2); hasText("7:45 am");
    view.rerender(section({ "meal-1": "07:15" })); expect(set).toHaveBeenCalledTimes(3);
    cleanup(); set.mockClear(); open({ "meal-1": "07:15" }, on([{ number: 1, time: "06:00" }]));
    expect([set.mock.calls.length, set.mock.lastCall![0].ask]).toEqual([1, false]);
    cleanup(); set.mockClear(); turnOn().rerender(section({ "meal-1": "07:45" }));
    answer(set, { ...OFF, ok: false }); alertHas("No reminders were set"); expect(set).toHaveBeenCalledTimes(2);
    cleanup(); set.mockClear(); open().rerender(section({ "meal-1": "07:45" })); expect(set).not.toHaveBeenCalled();
  });
  it("ignores an older request's answer and picks up a new phone zone on foreground", () => {
    turnOn(); const old = set.mock.lastCall![0].request; press("Turn off");
    emit({ ...on(), request: old }); hasText("Waiting for your iPhone");
    cleanup(); set.mockClear(); turnOn(); act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    answer(get, on(undefined, "Asia/Tokyo")); hasText("Asia/Tokyo"); expect(set).toHaveBeenCalledTimes(1);
  });
});

describe("JA-008 iPhone bridge script", () => {
  const shell = readFileSync(path.resolve(__dirname, "../../apple/MealCompanion/Apps/iOS/JADASWebShellView.swift"), "utf8");
  const script = /bridgeScript = """\n([\s\S]*?)\n {4}"""/.exec(shell)![1];
  it("posts each reminder message after the main-frame and origin check", () => {
    const postMessage = vi.fn();
    Object.assign(window, { webkit: { messageHandlers: { jadasNative: { postMessage } } } });
    new Function(script)();
    const message = { request: "r", account: "a", ask: true, meals: [{ number: 1, time: "08:00" }] };
    const guard = shell.indexOf("message.frameInfo.isMainFrame");
    expect(guard).toBeGreaterThan(0);
    expect(shell.indexOf('case "getMealReminders"')).toBeGreaterThan(guard);
    for (const action of ["getMealReminders", "setMealReminders", "clearMealReminders"] as const) {
      window.jadasNative![action]!(message);
      expect(postMessage).toHaveBeenLastCalledWith({ ...message, action });
      expect(shell).toMatch(new RegExp(`case [^\\n]*"${action}"`));
    }
  });
});
