// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Today from "@/app/page";
import { resetTestAccount } from "@/tests/helpers/account";
import type { ResolvedDay, ResolvedSlot, SlotId, SlotOverride, Store, StoredDay } from "@/lib/types";
import { alertEl, btn, click, deferred, fclick, ftxt, qbtn, qtxt, todayIsoLocal, ZERO_MACROS } from "./_fixtures";

const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const slot = (id: SlotId, time: string): ResolvedSlot => ({
  slot: id, time, label: `Meal ${id.split("-")[1]}`, components: [], macros: ZERO_MACROS, eaten: false,
  meal: { id: "mine", slot: id, name: "Rice bowl", components: [], macros: ZERO_MACROS, prepMinutes: 0, tags: [] },
});
const fixture = vi.hoisted(() => ({ store: null as unknown as Store, day: null as unknown as ResolvedDay, stored: null as StoredDay | null }));
const write = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({})));
const eaten = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({})));
const noteWrite = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => {}));
const dayMark = vi.hoisted(() => vi.fn<(date: string, complete: boolean) => Promise<StoredDay>>());
const logStates = vi.hoisted(() => ({ unsaved: new Set<string>(), retry: async (_id: string): Promise<unknown> => null }));
const deferredState = vi.hoisted(() => ({ refused: false, retry: async (_id: string): Promise<unknown> => ({ status: "waiting", repinned: false }) }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/store", async (o) => ({ ...(await o<typeof import("@/lib/store")>()), loadStore: () => fixture.store, saveStore: () => {}, getDay: () => fixture.stored }));
vi.mock("@/lib/resolve", async (o) => ({ ...(await o<typeof import("@/lib/resolve")>()), resolveDay: (_s: Store, d: string) => ({ ...fixture.day, date: d }) }));
vi.mock("@/lib/plan-day-client", async (o) => ({ ...(await o<typeof import("@/lib/plan-day-client")>()), saveItemOverride: write, saveEatenSlot: eaten }));
vi.mock("@/lib/plan-day-mark", () => ({ saveDayComplete: dayMark }));
vi.mock("@/lib/log/today-state", async (o) => ({ ...(await o<typeof import("@/lib/log/today-state")>()), savingElsewhere: async () => null }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: logStates.unsaved, lost: new Set() }),
  retryUnsavedCommit: (id: string) => logStates.retry(id),
}));
vi.mock("@/lib/log/picked-deferred", async (o) => ({
  ...(await o<typeof import("@/lib/log/picked-deferred")>()),
  readDeferred: async () => (deferredState.refused ? { refused: true } : undefined),
  retryDeferred: (_h: unknown, id: string) => deferredState.retry(id),
}));
vi.mock("@/lib/estimator-client", async (o) => ({ ...(await o<typeof import("@/lib/estimator-client")>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (o) => ({ ...(await o<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/log-note-client", () => ({ saveExtraNote: noteWrite }));

const vibrate = vi.fn(() => true), mount = () => act(async () => { render(<Today />); });
const reveal = (label: string) => {
  const card = btn(`Expand ${label}`).closest("[data-meal-card]") as HTMLElement;
  Object.defineProperty(card, "getBoundingClientRect", { value: () => ({ width: 300 }) });
  fireEvent.pointerDown(card, { pointerType: "mouse", button: 0, clientX: 260, clientY: 80 });
  fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 100, clientY: 80 });
  fireEvent.pointerUp(document, { pointerType: "mouse" });
};

beforeEach(async () => {
  await resetTestAccount(); HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vibrate.mockClear(); Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
  const today = todayIsoLocal();
  fixture.store = { version: 1, firstOpenedAt: today, days: {}, foods: {},
    settings: { trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, mealsPerDay: 3, slotTimes: {}, shiftMinutes: 0, changedAt: null } };
  fixture.day = { date: today, dayType: "rest", isFloorDay: false, targets: null,
    slots: [slot("meal-1", "08:00"), slot("meal-2", "12:30"), slot("meal-3", "18:30")], extras: [], consumed: ZERO_MACROS, waterCups: 0 };
  fixture.stored = null; logStates.unsaved = new Set(); logStates.retry = async () => null;
  deferredState.refused = false; deferredState.retry = async () => ({ status: "waiting", repinned: false });
  eaten.mockReset().mockImplementation(async (...a: unknown[]) => {
    const [d, id, at] = a as [string, SlotId, string | null], marks = { ...(fixture.stored?.eaten ?? {}) };
    if (at === null) delete marks[id]; else marks[id] = at;
    return (fixture.stored = { ...(fixture.stored ?? { date: d }), date: d, eaten: marks });
  });
  write.mockReset().mockImplementation(async (...a: unknown[]) => {
    const [d, id, val] = a as [string, SlotId, SlotOverride | null], itemOverrides = { ...(fixture.stored?.itemOverrides ?? {}) };
    if (val === null) delete itemOverrides[id]; else itemOverrides[id] = val;
    return (fixture.stored = { date: d, itemOverrides });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Today per-date meal actions", () => {
  it("clears, deletes, refuses eaten delete, adds meal 4, times out Undo, and isolates accounts", async () => {
    const d = todayIsoLocal(), prior: SlotOverride = { baseMealId: "mine", components: [], title: "My rice", time: "09:15" };
    fixture.stored = { date: d, itemOverrides: { "meal-1": prior } };
    await mount(); reveal("Meal 1"); click("Clear Meal 1");
    await waitFor(() => expect(write).toHaveBeenCalledWith(d, "meal-1", { baseMealId: "mine", components: [], time: "09:15", cleared: true }));
    await fclick("Undo"); await waitFor(() => expect(write).toHaveBeenLastCalledWith(d, "meal-1", prior));
    cleanup(); fixture.stored = null;
    await mount(); reveal("Meal 1"); click("Delete Meal 1");
    await waitFor(() => expect(write).toHaveBeenCalledWith(d, "meal-1", { baseMealId: "mine", components: [], removed: true }));
    await fclick("Undo"); await waitFor(() => expect(write).toHaveBeenLastCalledWith(d, "meal-1", null));
    click("+ Add a meal"); await waitFor(() => expect(write).toHaveBeenCalledWith(d, "meal-4", { baseMealId: null, components: [], added: true, followPlan: true, time: "21:00" }));
    cleanup(); write.mockClear(); fixture.stored = { date: d, eaten: { "meal-1": "2026-09-27T12:00:00Z" } };
    await mount(); reveal("Meal 1"); click("Delete Meal 1");
    expect(write).not.toHaveBeenCalled(); expect((await alertEl()).textContent).toContain("Mark this meal not eaten");
    cleanup(); fixture.stored = null; await mount(); vi.useFakeTimers();
    reveal("Meal 1"); click("Delete Meal 1"); await act(async () => { await Promise.resolve(); });
    expect(btn("Undo")).toBeTruthy(); act(() => { vi.advanceTimersByTime(4_999); }); expect(btn("Undo")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); }); expect(qbtn("Undo")).toBeNull(); vi.useRealTimers();
    cleanup(); await mount(); reveal("Meal 1"); click("Delete Meal 1");
    const undoBtn = await screen.findByRole("button", { name: "Undo" }), calls = write.mock.calls.length;
    await resetTestAccount(OTHER_USER); await waitFor(() => expect(qbtn("Undo")).toBeNull());
    fireEvent.click(undoBtn); expect(write).toHaveBeenCalledTimes(calls);
    cleanup(); await resetTestAccount(); const gate = deferred<object>(); write.mockImplementationOnce(() => gate.promise);
    await mount(); reveal("Meal 1"); click("Delete Meal 1"); await resetTestAccount(OTHER_USER);
    await act(async () => { gate.reject(new Error("old")); }); expect(qtxt("That change did not save. Try again.")).toBeNull();
  });
});

describe("Today eaten feedback, write safety, and note Undo", () => {
  it("confirms eaten mark with haptic/clocks, handles failures/conflicts/switches, and routes retries", async () => {
    const d = todayIsoLocal(); vi.useFakeTimers({ toFake: ["Date"] }); await mount();
    vi.setSystemTime(Date.now() + 20_000); const tapAt = new Date().toISOString(); click("Mark eaten, Meal 2");
    expect((await ftxt("Meal 2 marked eaten.")).closest("[role=status]")?.querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
    expect(eaten.mock.calls[0].slice(0, 4)).toEqual([d, "meal-2", tapAt, tapAt]);
    expect([vibrate.mock.calls.length, btn("Mark eaten, Meal 2").getAttribute("data-feedback-state"),
      btn("Mark eaten, Meal 1").hasAttribute("data-feedback-state")]).toEqual([1, "success", false]);
    vi.setSystemTime(Date.now() + 5_000); const undoAt = new Date().toISOString(); click("Undo");
    await waitFor(() => expect(eaten).toHaveBeenCalledTimes(2)); expect(eaten.mock.calls[1].slice(0, 4)).toEqual([d, "meal-2", null, undoAt]);
    vi.useRealTimers(); cleanup(); vibrate.mockClear(); eaten.mockImplementationOnce(async () => { throw new Error("The eaten mark did not save."); });
    await mount(); click("Mark eaten, Meal 2"); expect((await alertEl()).textContent).toContain("The eaten mark did not save."); expect(vibrate).not.toHaveBeenCalled();
    cleanup(); eaten.mockClear(); await mount(); click("Mark eaten, Meal 2"); await ftxt("Meal 2 marked eaten.");
    fixture.stored = { date: d, eaten: {} }; click("Undo"); expect(eaten).toHaveBeenCalledTimes(1); expect((await alertEl()).textContent).toContain("changed again");
    cleanup(); const gate = deferred<object>(); eaten.mockReset().mockImplementationOnce(() => gate.promise); vibrate.mockClear();
    await mount(); click("Mark eaten, Meal 2"); await act(async () => {}); await resetTestAccount(OTHER_USER);
    await act(async () => { gate.resolve({}); }); expect(vibrate).not.toHaveBeenCalled(); expect(qtxt("Meal 2 marked eaten.")).toBeNull();
    cleanup(); await resetTestAccount(); eaten.mockReset().mockResolvedValue({}); await mount(); click("Mark eaten, Meal 2");
    await ftxt("Meal 2 marked eaten."); const undo = btn("Undo"); await resetTestAccount(OTHER_USER);
    await act(async () => { fireEvent.click(undo); }); expect(eaten).toHaveBeenCalledTimes(1);
    cleanup(); await resetTestAccount();
    const entry = {
      id: "entry-9", foodId: "f", name: "Soup", portionLabel: "bowl", qty: 1, grams: 300,
      macros: { kcal: 200, protein: 10, carbs: 20, fat: 5 }, at: new Date().toISOString(),
    };
    fixture.day = { ...fixture.day, extras: [entry] }; logStates.unsaved = new Set([entry.id]);
    const retry = vi.fn(async () => null); logStates.retry = retry; vibrate.mockClear(); await mount();
    const retryEl = await ftxt("Not saved yet. Tap to try again."); await act(async () => { fireEvent.click(retryEl); });
    expect(retry).toHaveBeenCalledWith(entry.id); expect(vibrate).not.toHaveBeenCalled(); expect(retryEl.getAttribute("data-feedback-state")).toBeNull();
    expect(screen.queryByRole("status", { name: /./ })).toBeNull();
    cleanup();
    const def = { ...entry, id: "entry-10", name: "Oats", grams: 0, massUnknown: true as const, notSaved: "Not saved: refused." };
    fixture.day = { ...fixture.day, extras: [def] }; deferredState.refused = true;
    const defRetry = vi.fn(async () => ({ status: "waiting" as const, repinned: false })), plainRetry = vi.fn(async () => null);
    deferredState.retry = defRetry; logStates.retry = plainRetry; await mount();
    await act(async () => { fireEvent.click(await ftxt("Not saved. Try again.")); });
    expect(defRetry).toHaveBeenCalledWith(def.id); expect(plainRetry).not.toHaveBeenCalled();
  });

  it("handles note Undo, whitespace no-op, failure retention, concurrent edit, and account switch", async () => {
    const d = todayIsoLocal(), ENTRY = { id: "entry-1", foodId: "f", name: "Toast", portionLabel: "slice", qty: 1, grams: 30,
      macros: { kcal: 80, protein: 3, carbs: 15, fat: 1 }, at: new Date().toISOString(), note: "old note" };
    fixture.day = { ...fixture.day, extras: [ENTRY] }; fixture.stored = { date: d, extras: [ENTRY] };
    noteWrite.mockReset().mockImplementation(async (...a: unknown[]) => {
      const [, id, text] = a as [string, string, string], note = text.trim();
      fixture.stored = { ...fixture.stored!, extras: (fixture.stored?.extras ?? []).map((e) => (e.id === id ? { ...e, note: note || undefined } : e)) };
    });
    const saveNote = async (text: string) => {
      await mount(); click(/^(Edit|Add) note$/);
      fireEvent.change(await screen.findByPlaceholderText(/How it went/, {}, { timeout: 4000 }), { target: { value: text } });
      await act(async () => { click("Save note"); });
    };
    await saveNote("new note  ");
    expect(noteWrite).toHaveBeenCalledWith(d, ENTRY.id, "new note");
    expect(fixture.stored?.extras?.[0].note).toBe("new note");
    const status = (await ftxt("Note saved.")).closest("[role=status]") as HTMLElement;
    await act(async () => { click("Undo", status); }); await waitFor(() => expect(noteWrite).toHaveBeenLastCalledWith(d, ENTRY.id, "old note"));
    expect(qtxt(/changed again/)).toBeNull();
    cleanup(); noteWrite.mockClear(); await saveNote("  old note \n"); expect(noteWrite).not.toHaveBeenCalled(); expect(qtxt("Note saved.")).toBeNull();
    cleanup(); noteWrite.mockImplementationOnce(async () => { throw new Error("offline"); }); await saveNote("will fail");
    expect((await alertEl()).textContent).toContain("Could not save your note");
    expect((screen.getByPlaceholderText(/How it went/) as HTMLTextAreaElement).value).toBe("will fail"); expect(qtxt("Note saved.")).toBeNull();
    cleanup(); noteWrite.mockClear(); fixture.stored = { date: d, extras: [ENTRY] }; await saveNote("new note");
    const s2 = (await ftxt("Note saved.")).closest("[role=status]") as HTMLElement;
    fixture.stored = { ...fixture.stored!, extras: [{ ...ENTRY, note: "edited elsewhere" }] };
    await act(async () => { click("Undo", s2); }); expect(noteWrite).toHaveBeenCalledTimes(1); expect((await alertEl()).textContent).toContain("changed again");
    cleanup(); noteWrite.mockClear(); fixture.stored = { date: d, extras: [ENTRY] }; await saveNote("new note");
    const undo = btn("Undo", (await ftxt("Note saved.")).closest("[role=status]") as HTMLElement);
    await resetTestAccount(OTHER_USER); await act(async () => { fireEvent.click(undo); }); expect(noteWrite).toHaveBeenCalledTimes(1);
  });
});

describe("Today and the fully logged mark", () => {
  it("shows the mark on the day strip at once, with the other meal places empty", async () => {
    const d = todayIsoLocal(), stored: StoredDay = { date: d, eaten: { "meal-1": `${d}T08:00:00.000Z` } };
    const [first, ...rest] = fixture.day.slots;
    fixture.day = { ...fixture.day, slots: [{ ...first, eaten: true }, ...rest.map((s) => ({ ...s, meal: null }))] };
    fixture.stored = stored; fixture.store = { ...fixture.store, days: { [d]: stored } };
    dayMark.mockImplementation(async (date, complete) => {
      fixture.stored = { ...stored, dayCompleteAt: complete ? `${date}T20:00:00.000Z` : undefined };
      fixture.store = { ...fixture.store, days: { [date]: fixture.stored } };
      return fixture.stored;
    });
    await mount();
    const onStrip = (status: string) => waitFor(() =>
      expect(document.querySelector(`button[data-date="${d}"]`)?.getAttribute("aria-label")).toContain(status));
    await onStrip("partially done");
    fireEvent.click(screen.getByRole("checkbox", { name: "I logged everything I ate today" }));
    await onStrip("all done"); expect(dayMark).toHaveBeenCalledWith(d, true);
  });
});

describe("Today and a food search opened from the coach", () => {
  it("moves to today before it opens, so a past day does not take the food", async () => {
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    const past = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    window.history.replaceState(null, "", `/?log=open&q=overnight%20oats&d=${past}`);
    await mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("d")).toBe(todayIsoLocal()));
    expect(await screen.findByDisplayValue("overnight oats", {}, { timeout: 4000 })).toBeTruthy();
    window.history.replaceState(null, "", "/");
  });
});


it("keeps the day switch in the calendar while the signed-in plan is unavailable", async () => {
  await mount();
  const controls = document.querySelector<HTMLDetailsElement>("#day-controls")!;
  controls.open = true;
  const toggle = screen.getByRole("button", { name: /Day type: rest day/i });
  expect(controls.contains(toggle)).toBe(true);
  fireEvent.click(toggle);
  expect(await screen.findByRole("menuitemradio", { name: /Training day/ })).toBeTruthy();
});
