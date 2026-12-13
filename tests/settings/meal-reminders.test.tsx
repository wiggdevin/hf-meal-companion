// @vitest-environment jsdom
/**
 * JA-008: meal reminders inside the iPhone app (docs/audit/jados-register/README.md). The control
 * says "On" only from what the iPhone answers, and is absent where the app cannot set reminders.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScheduleSection from "@/components/settings/ScheduleSection";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetDeparture, __setDepartureDeps, beginDeparture } from "@/lib/device/departure";
import type { SlotId } from "@/lib/types";

vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: vi.fn(async () => []) }));

type Sent = { request: string; account: string; ask?: boolean; meals?: { number: number; time: string }[] };
type Answer = { ok: boolean; permission: string; zone: string; meals: { number: number; time: string }[] };

const OFF: Answer = { ok: true, permission: "allowed", zone: "", meals: [] };
const NOT_ASKED: Answer = { ...OFF, permission: "notAsked" };
const get = vi.fn<(sent: Sent) => void>();
const set = vi.fn<(sent: Sent) => void>();
const clear = vi.fn<(sent: Sent) => void>();

function answer(call: typeof set, detail: Answer): void {
  const { request } = call.mock.lastCall![0];
  act(() => { window.dispatchEvent(new CustomEvent("jados:meal-reminders", { detail: { ...detail, request } })); });
}

const on = (meals = set.mock.lastCall![0].meals!, zone = "America/Denver"): Answer =>
  ({ ok: true, permission: "allowed", zone, meals });

const section = (slotTimes: Partial<Record<SlotId, string>> = {}, shiftMinutes = 0) => (
  <ScheduleSection shiftMinutes={shiftMinutes} slotTimes={slotTimes} timeZone="America/New_York" mealsPerDay={3}
    onShiftChange={() => {}} onSlotTimeChange={() => {}} />
);

const row = () => screen.queryByRole("group", { name: "iPhone reminders" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

/** Renders, answers the first read, and turns reminders on. */
function turnOn() {
  const view = render(section({ "meal-1": "07:15" }));
  answer(get, NOT_ASKED);
  press("Turn on");
  answer(set, on());
  return view;
}

beforeEach(() => {
  bindAccount("account-a");
  window.jadasNative = { isNativeIOS: true, getMealReminders: get, setMealReminders: set, clearMealReminders: clear };
});
afterEach(() => {
  cleanup();
  __resetDeparture();
  unbindAccount();
  delete window.jadasNative;
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("Settings › iPhone reminders", () => {
  it("shows nothing in a browser, in an older app build, or on the server", () => {
    expect(renderToStaticMarkup(section())).not.toContain("iPhone reminders");
    window.jadasNative = { isNativeIOS: true };
    render(section());
    expect(row()).toBeNull();
    cleanup();
    delete window.jadasNative;
    render(section());
    expect(row()).toBeNull();
    expect(screen.getByRole("button", { name: "Add to Calendar" })).toBeTruthy();
  });

  it("only reads when it opens, so no permission is asked", () => {
    render(section());
    expect(get).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
    answer(get, NOT_ASKED);
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
    expect(set).not.toHaveBeenCalled();
  });

  it("is on only after the iPhone answers, with its times and its zone", () => {
    render(section({ "meal-1": "07:15" }));
    answer(get, NOT_ASKED);
    press("Turn on");
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.lastCall![0]).toMatchObject({ account: "account-a", ask: true });
    expect(set.mock.lastCall![0].meals!.map((meal) => meal.number)).toEqual([1, 2, 3]);
    expect(set.mock.lastCall![0].meals![0].time).toBe("07:15");
    expect(row()!.textContent).toContain("Waiting for your iPhone");
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();

    // The zone and the times are the iPhone's, not the saved zone and not the tap's.
    answer(set, on([{ number: 1, time: "07:15" }, { number: 2, time: "13:05" }], "Asia/Tokyo"));
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
    expect(row()!.textContent).toContain("Asia/Tokyo");
    expect(row()!.textContent).not.toContain("America/New_York");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toEqual(expect.arrayContaining(["Meal 17:15 am", "Meal 21:05 pm"]));
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("a read the iPhone refuses is not shown as off", () => {
    render(section());
    answer(get, { ...OFF, ok: false });
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t check");
    expect(row()!.textContent).not.toContain("Off.");
    expect(set).not.toHaveBeenCalled();
  });

  it("denied: says how to allow it in iOS Settings, and sees it once allowed", () => {
    render(section());
    answer(get, NOT_ASKED);
    press("Turn on");
    answer(set, { ...OFF, ok: false, permission: "denied" });
    expect(row()!.textContent).toContain("iOS Settings");
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();

    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    answer(get, OFF);
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
    expect(row()!.textContent).not.toContain("iOS Settings");
  });

  it("denied wins over reminders iOS still holds but will not show", () => {
    render(section());
    answer(get, { ...on([{ number: 1, time: "08:00" }]), permission: "denied" });
    expect(row()!.textContent).toContain("iOS Settings");
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    expect(set).not.toHaveBeenCalled();
  });

  it("failed: says nothing was set, and a retry can work", () => {
    render(section());
    answer(get, OFF);
    press("Turn on");
    answer(set, { ...OFF, ok: false });
    expect(screen.getByRole("alert").textContent).toContain("No reminders were set");
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    press("Turn on");
    answer(set, on());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
  });

  it("no answer: says so, never says on, and still takes a late answer", () => {
    vi.useFakeTimers();
    render(section());
    answer(get, OFF);
    press("Turn on");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByRole("alert").textContent).toContain("did not answer");
    expect(row()!.textContent).not.toContain("Off.");
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    press("Turn on");
    expect(set).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });
    answer(set, on());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
  });

  it("off: clears, and is off only after the iPhone answers", () => {
    turnOn();
    press("Turn off");
    expect(clear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
    answer(clear, OFF);
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
    expect(screen.queryByText("America/Denver", { exact: false })).toBeNull();
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("off that iOS did not carry out stays on and says so", () => {
    turnOn();
    press("Turn off");
    answer(clear, { ...on(), ok: false });
    expect(screen.getByRole("alert").textContent).toContain("still on");
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
  });

  it("changed meal times are set again once, without asking for permission", () => {
    const view = turnOn();
    view.rerender(section({ "meal-1": "07:15" }));
    expect(set).toHaveBeenCalledTimes(1);
    view.rerender(section({ "meal-1": "07:45" }));
    view.rerender(section({ "meal-1": "07:45" }));
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.lastCall![0].ask).toBe(false);
    expect(set.mock.lastCall![0].meals![0].time).toBe("07:45");
    answer(set, on());
    expect(set).toHaveBeenCalledTimes(2);
    expect(row()!.textContent).toContain("7:45 am");
    // Back to the first time is a new change.
    view.rerender(section({ "meal-1": "07:15" }));
    expect(set).toHaveBeenCalledTimes(3);
  });

  it("times changed elsewhere are set again when Settings opens", () => {
    render(section({ "meal-1": "07:15" }));
    answer(get, on([{ number: 1, time: "06:00" }]));
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.lastCall![0].ask).toBe(false);
  });

  it("a re-set that fails says so and does not loop", () => {
    const view = turnOn();
    view.rerender(section({ "meal-1": "07:45" }));
    answer(set, { ...OFF, ok: false });
    expect(screen.getByRole("alert").textContent).toContain("No reminders were set");
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("changed times while off set nothing", () => {
    const view = render(section());
    answer(get, OFF);
    view.rerender(section({ "meal-1": "07:45" }));
    expect(set).not.toHaveBeenCalled();
  });

  it("an answer to an older request changes nothing", () => {
    turnOn();
    const old = set.mock.lastCall![0].request;
    press("Turn off");
    act(() => {
      window.dispatchEvent(new CustomEvent("jados:meal-reminders", { detail: { ...on(), request: old } }));
    });
    expect(row()!.textContent).toContain("Waiting for your iPhone");
  });

  it("a new phone zone shows after the app comes back to the front", () => {
    turnOn();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    answer(get, on(undefined, "Asia/Tokyo"));
    expect(row()!.textContent).toContain("Asia/Tokyo");
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("leaving the account clears them, and nothing is set again after it", async () => {
    __setDepartureDeps({ reload: () => {}, quietMs: 0, settleMs: 50 });
    const view = turnOn();
    await act(async () => { await beginDeparture(); });
    expect(clear).toHaveBeenCalledTimes(1);
    view.rerender(section({ "meal-1": "09:45" }));
    expect(set).toHaveBeenCalledTimes(1);
  });
});
