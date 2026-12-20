// @vitest-environment jsdom
/** Recipe widget writes, day rollover, account-change guards, and photo-read provenance. */
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { BY_APP, byJev, byModel } from "@/lib/provenance";
import type { Provenance } from "@/lib/types";
import { btn, click, emit, HUB_DAY, HUB_SLOTS, macros, makeDeferred, makeHubAsk, makeTurnAnswer, tap } from "./_fixtures";

const m = vi.hoisted(() => ({ applyCoachAction: vi.fn(), logDescribed: vi.fn(), proposeDescribed: vi.fn(),
  resolveDay: vi.fn(), postTurn: vi.fn(), uploadPlanPhoto: vi.fn(), readPlanPhoto: vi.fn() }));
vi.mock("@/lib/coach/apply-client", () => ({ applyCoachAction: m.applyCoachAction }));
vi.mock("@/lib/plan/photo-log", () => ({ logDescribed: m.logDescribed, logPlatePhoto: vi.fn(),
  proposeDescribed: m.proposeDescribed, proposePlate: vi.fn(), commitPanelDraft: vi.fn() }));
vi.mock("@/lib/resolve", () => ({ resolveDay: m.resolveDay }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({}) }));
vi.mock("@/lib/coach-client", async (orig) => ({ ...(await orig<typeof import("@/lib/coach-client")>()), postTurn: m.postTurn }));
vi.mock("@/lib/plan/inspire-client", async (orig) => ({ ...(await orig<typeof import("@/lib/plan/inspire-client")>()),
  uploadPlanPhoto: m.uploadPlanPhoto, readPlanPhoto: m.readPlanPhoto }));
vi.mock("@/components/CoachComposedCard", async () => {
  const { default: AiLabel } = await import("@/components/ui/AiLabel");
  return { default: ({ onAction, meal, provenance }: {
    onAction: (action: unknown) => void; meal: { wish: string }; provenance?: Provenance;
  }) => <div data-testid="composed-card">{meal.wish}<AiLabel provenance={provenance} />
    <button type="button" onClick={() => onAction({ kind: "log_meal", actionId: crypto.randomUUID() })}>Log this meal</button>
  </div> };
});
import HubAnswer, { applyAs, hubApplyPrefix } from "@/components/recipes-hub/HubAnswer";
import { answerProvenance, useHubAsk } from "@/components/recipes-hub/useHubAsk";
import { usePlanPhoto } from "@/components/plan/usePlanPhoto";
import { clearFlightOutcomesUnder, flightOutcome, resetFlightsForTests } from "@/components/single-flight";
import { msToNextSlot, readHubDay, useHubDay, type HubDay } from "@/components/recipes-hub/useHubDay";

const DAY: HubDay = { date: "2026-10-04", remaining: macros(1500), slot: "meal-2", time: "12:00", label: "Meal 2" };
const PHOTO_READ = byModel("plan-photo");
const photoTurn = (provenance?: Provenance) => makeTurnAnswer("Try this.", {
  composed: [{ wish: "Spinach omelette", items: [{ foodRefId: "f1" }] }], ...(provenance ? { provenance } : {}) });
const labels = () => [...document.querySelectorAll("[data-ai-label]")].map((n) => [n.getAttribute("data-ai-label"), n.textContent]);
const photoHook = (extra = {}) => renderHook(() => usePlanPhoto({ slot: "meal-2", date: "2026-10-04", time: "12:00",
  targetKcal: 500, onLogged: vi.fn(), onError: vi.fn(), onAccountChanged: vi.fn(), ...extra }));
const resolveApplied = (p: ReturnType<typeof makeDeferred<unknown>>) => act(async () => { p.resolve({ status: "applied" }); });

beforeEach(() => {
  resetFlightsForTests(); unbindAccount(); bindAccount("user-a"); m.applyCoachAction.mockReset(); m.postTurn.mockReset();
  m.logDescribed.mockReset().mockResolvedValue({ ok: true, date: "2026-10-04" });
  m.proposeDescribed.mockReset().mockResolvedValue({ ok: false, message: "Nothing matched to log." });
  m.uploadPlanPhoto.mockReset().mockResolvedValue({ image: new Blob(), mediaPath: "m1" });
  m.readPlanPhoto.mockReset().mockResolvedValue({ kind: "ingredients", title: null,
    ingredients: ["eggs", "spinach"], provenance: PHOTO_READ });
  m.resolveDay.mockReset().mockImplementation((_s: unknown, date: string) =>
    ({ date, slots: HUB_SLOTS, targets: macros(2000), consumed: macros(500) }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("a composed meal from the recipe widget", () => {
  const mount = (over: Record<string, unknown> = {}) => {
    const opening = currentAccountOrNull();
    return render(<HubAnswer day={DAY} ask={makeHubAsk({
      response: { messages: [], composed: [{ wish: "A wrap", items: [{ foodRefId: "f1" }] }] }, asked: { label: "A wrap", text: "A wrap" },
      account: () => (opening && currentAccountOrNull()?.epoch === opening.epoch ? opening : null), ...over }) as never} />);
  };
  const start = () => { const pending = makeDeferred<unknown>(); m.applyCoachAction.mockReturnValue(pending.promise);
    return { pending, view: mount() }; };
  it("applies once on double-tap and blocks or discards writes across account changes", async () => {
    const { pending } = start(), button = btn("Log this meal");
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    expect(m.applyCoachAction).toHaveBeenCalledTimes(1); await resolveApplied(pending); expect(screen.getByText("Done.")).toBeTruthy();
    cleanup(); const p2 = start(); await tap("Log this meal"); bindAccount("user-b"); await resolveApplied(p2.pending);
    expect([screen.queryByText("Done."), Boolean(screen.getByText(/Account changed/))]).toEqual([null, true]);
    cleanup(); resetFlightsForTests(); bindAccount("user-a"); m.applyCoachAction.mockReset();
    mount(); bindAccount("user-b"); await tap("Log this meal"); expect(m.applyCoachAction).not.toHaveBeenCalled();
  });
  it("sends one action when closed mid-save, opened again and tapped (audit r4)", async () => {
    const { pending, view } = start(); await tap("Log this meal"); view.unmount(); mount();
    expect(screen.getByText("Saving…")).toBeTruthy(); await tap("Log this meal"); expect(m.applyCoachAction).toHaveBeenCalledTimes(1);
    await resolveApplied(pending); expect(screen.queryByText("Saving…")).toBeNull();
    await tap("Log this meal"); expect(m.applyCoachAction).toHaveBeenCalledTimes(2);
  });
  it.each<[string, boolean]>([["after settle (f2 MAJOR)", true], ["while in flight (g1 MAJOR)", false]])(
    "shows Done. on a widget that remounted %s", async (_, before) => {
      const { pending, view } = start(); await tap("Log this meal"); view.unmount();
      if (before) await resolveApplied(pending);
      mount(); if (!before) { expect(screen.getByText("Saving…")).toBeTruthy(); await resolveApplied(pending); }
      expect(screen.getByText("Done.")).toBeTruthy();
    });
  it("calls apply under the opening account and announces Thinking once outside live wrapper", async () => {
    let boundAtCall: string | undefined;
    m.applyCoachAction.mockImplementation(async () => { boundAtCall = currentAccountOrNull()?.userId; return { status: "applied" }; });
    mount(); await tap("Log this meal"); expect([boundAtCall, Boolean(screen.getByText("Done."))]).toEqual(["user-a", true]);
    cleanup(); const { container } = mount({ loading: true });
    const live = [...container.querySelectorAll("[aria-live], [role=status], [role=alert]")];
    expect([container.querySelector("[aria-live]:has([aria-live])"),
      (container.firstElementChild as HTMLElement).hasAttribute("aria-live"),
      live.filter((n) => n.textContent?.includes("Finding recipes")).length]).toEqual([null, false, 1]);
  });
});
describe("plate photo, day rollover, Check it tap, and settlements", () => {
  it("re-reads a plate photo, computes msToNextSlot, rolls over at slot start, and re-reads on plan", () => {
    const rereadPhoto = vi.fn();
    const plate = { kind: "plate", title: null, ingredients: [],
      plate: { kcal: 500, protein: 30, carbs: 50, fat: 10, title: null, items: [{ name: "Rice", grams: 200 }] } };
    render(<HubAnswer day={{ ...DAY, remaining: null }} ask={makeHubAsk({
      asked: { label: "Your photo", text: "" }, photoRead: "plate", rereadPhoto, photo: { logging: null, shown: plate } }) as never} />);
    click("Pick from menu instead"); expect(rereadPhoto).toHaveBeenCalledExactlyOnceWith("menu"); cleanup();
    expect([msToNextSlot(HUB_SLOTS, new Date(2026, 9, 4, 11, 59, 30)),
      msToNextSlot(HUB_SLOTS, new Date(2026, 9, 4, 12, 0, 0)),
      msToNextSlot(HUB_SLOTS, new Date(2026, 9, 4, 23, 0, 0))]).toEqual([30_000, 6 * 3600_000, 3600_000]);
    const planned = renderHook(() => useHubDay()); expect(planned.result.current.remaining?.kcal).toBe(1500);
    m.resolveDay.mockImplementation((_s: unknown, d: string) =>
      ({ date: d, slots: HUB_SLOTS, targets: macros(2000), consumed: macros(1200) }));
    emit("recipe-plan-accepted"); expect(planned.result.current.remaining?.kcal).toBe(800); cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); vi.setSystemTime(new Date(2026, 9, 4, 11, 58, 0));
    const { result } = renderHook(() => useHubDay()); expect(result.current.slot).toBe("meal-1");
    act(() => { vi.advanceTimersByTime(2 * 60_000 + 10); });
    expect([result.current.slot, result.current.label]).toEqual(["meal-2", "Meal 2"]);
  });
  it("files a Check it tap under the meal of the tap, not the one last rendered", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 9, 4, 11, 59, 0));
    const stale = readHubDay(); expect(stale.slot).toBe("meal-1");
    const { result } = renderHook(() => useHubAsk({ day: stale, recipesOn: false }));
    vi.setSystemTime(new Date(2026, 9, 4, 12, 1, 0)); await act(async () => { result.current.logIt("two slices of lasagna"); });
    expect([m.proposeDescribed.mock.calls.length, m.logDescribed.mock.calls.length, m.proposeDescribed.mock.calls[0].slice(1)])
      .toEqual([1, 0, ["two slices of lasagna", "meal-2", { date: "2026-10-04", time: "12:00" }]]);
  });
  it("reports neither Logged. nor error on late log and forgets stale outcome after cleanup", async () => {
    const pending = makeDeferred<unknown>(); m.logDescribed.mockReturnValueOnce(pending.promise);
    const onLogged = vi.fn(), onError = vi.fn(), onAccountChanged = vi.fn();
    const { result } = photoHook({ onLogged, onError, onAccountChanged }); let done!: Promise<void>;
    act(() => { done = result.current.logText(currentAccountOrNull()!, "a sandwich"); });
    bindAccount("user-b"); await act(async () => { pending.resolve({ ok: true, date: "2026-10-04" }); await done; });
    expect([onLogged.mock.calls.length, onAccountChanged.mock.calls.length]).toEqual([0, 1]);
    expect(onError).not.toHaveBeenCalledWith(expect.any(String));
    const h = currentAccountOrNull()!, p2 = makeDeferred<{ status: string }>(); m.applyCoachAction.mockReturnValue(p2.promise);
    let hubOpen = true; const flight = applyAs(h, { actionId: "a1" } as Parameters<typeof applyAs>[1], null, "UTC", () => hubOpen);
    hubOpen = false; clearFlightOutcomesUnder(hubApplyPrefix(h.userId));
    await act(async () => { p2.resolve({ status: "applied" }); await flight; });
    expect(flightOutcome(hubApplyPrefix(h.userId))).toBeUndefined();
  });
  it.each<[string, (p: ReturnType<typeof makeDeferred<unknown>>) => void]>([
    ["rejects with a different error", (p) => p.reject(new Error("Couldn’t read that. Try again."))],
    ["actually resolves", (p) => p.resolve({ kind: "ingredients", title: null, ingredients: [] })],
  ])("rejects a read as AccountChanged when it %s after an account change", async (_, settleRead) => {
    const pending = makeDeferred<unknown>(); m.readPlanPhoto.mockReturnValueOnce(pending.promise);
    const { result } = photoHook(); let caught: unknown;
    const attempt = result.current.read(currentAccountOrNull()!, { file: new Blob() }).catch((e: unknown) => { caught = e; });
    await waitFor(() => expect(m.readPlanPhoto).toHaveBeenCalled());
    bindAccount("user-b"); await act(async () => { settleRead(pending); await attempt; });
    expect(caught).toBeInstanceOf(AccountChanged);
  });
});
describe("photo-read provenance in the recipe widget", () => {
  const handle: { current: ReturnType<typeof useHubAsk> | null } = { current: null };
  function Harness() {
    const ask = useHubAsk({ day: HUB_DAY, recipesOn: false }); useEffect(() => { handle.current = ask; });
    return <HubAnswer ask={ask} day={HUB_DAY} />;
  }
  const readPhoto = async () => { render(<Harness />); await act(async () => { await handle.current!.readPhoto(new Blob()); }); };
  it("answerProvenance falls back to photo read only when the turn has no label", () => {
    expect([byModel("coach-turn"), byJev("suggest-options"), byJev("intent"), BY_APP, undefined]
      .map((p) => answerProvenance(p, PHOTO_READ)))
      .toEqual([byModel("coach-turn"), byJev("suggest-options"), PHOTO_READ, PHOTO_READ, PHOTO_READ]);
    expect([answerProvenance(byJev("intent"), null), answerProvenance(undefined, null), answerProvenance(undefined, BY_APP)])
      .toEqual([byJev("intent"), undefined, BY_APP]);
  });
  it("labels answer and cards AI from photo read, keeps on retry, drops on next typed ask", async () => {
    m.postTurn.mockResolvedValue(photoTurn(byJev("intent"))); await readPhoto();
    await waitFor(() => expect(screen.getByTestId("composed-card")).toBeTruthy());
    expect([m.postTurn.mock.calls.length, labels()]).toEqual([1, [["model", "AIWritten by AI"], ["model", "AIWritten by AI"]]]);
    await act(async () => { await handle.current!.send("Something with chicken"); });
    await waitFor(() => expect(m.postTurn).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("composed-card")).toBeTruthy()); expect(labels()).toEqual([]);
    cleanup(); m.postTurn.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(photoTurn(undefined));
    await readPhoto(); await waitFor(() => expect(btn("Try again")).toBeTruthy());
    await act(async () => { handle.current!.retry(); });
    await waitFor(() => expect(screen.getByTestId("composed-card")).toBeTruthy());
    expect(labels().map(([source]) => source)).toEqual(["model", "model"]);
  });
});
