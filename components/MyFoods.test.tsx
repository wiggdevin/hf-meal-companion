// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import type { RuleMark } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { btn, makeFood, stubVibrate, swipeTouch, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const membership = vi.hoisted(() => ({ set: vi.fn(async (..._a: unknown[]) => ({ truncated: false })) }));
const hide = vi.hoisted(() => ({
  can: vi.fn(async (..._a: unknown[]) => false), hide: vi.fn(async (..._a: unknown[]) => true),
  unhide: vi.fn(async (..._a: unknown[]) => true),
}));
const seeded = vi.hoisted(() => ({ foods: {} as Record<string, Food> }));
const eligible = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/prefs-client")>()), setFoodMembership: membership.set, saveFoodEdits: vi.fn(),
}));
vi.mock("@/lib/foods/hide-client", () => ({ canHideFood: hide.can, hideFood: hide.hide, unhideFood: hide.unhide }));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  const store = () => ({ ...actual.defaultStore(), foods: seeded.foods });
  const put = (f: Food) => { seeded.foods = { ...seeded.foods, [f.id]: f }; return store(); };
  return { ...actual, loadStore: store, upsertFood: put,
    setFoodStatus: (id: string, status: Food["status"]) => put({ ...seeded.foods[id], status }),
    setFoodNote: (id: string, note: string) => put({ ...seeded.foods[id], note }) };
});
vi.mock("@/lib/foods/eligible-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: eligible.load,
}));

const { default: EatsFoods, AvoidFoods, foodRowSwipeDecision, removeDragStyle } = await import("./MyFoods");
const { eatsRuleMark, EATS_NOT_CHECKED, EATS_RULES_CHECKING, EATS_RULES_FIRST_CHECK, EATS_RULES_STALE,
  EATS_RULES_UNCHECKED, ELIGIBLE_REFRESH_MS, ELIGIBLE_RETRY_MS, UNJUDGED_RETRY_MS } = await import("./MyFoods.rule-marks");
const { SYNCED_EVENT } = await import("@/lib/sync/client");
const { StampedEligibleSet, eligibleLocalSentences } = await import("@/lib/foods/eligible-client");
const { foodRulesEpoch, noteFoodRulesChanged } = await import("@/lib/foods/rules-epoch");
const { reserveFoodMembershipIntent, saveFoodEdits } = await import("@/lib/foods/prefs-client");

const mk = (id: string, name: string, over: Partial<Food> = {}) => makeFood({ id, name, ...over });
const seed = (...foods: Food[]) => { seeded.foods = Object.fromEntries(foods.map((f) => [f.id, f])); };
const rowEl = (n: string) => btn(`Edit ${n}`).closest("[data-food-row]")!.parentElement as HTMLElement;
const markOf = (n: string) => rowEl(n).querySelector("[data-rule-mark]");
const markAttr = (n: string) => markOf(n)?.getAttribute("data-rule-mark") ?? null;
const waitPb = () => waitFor(() => expect(markOf("Peanut butter")).not.toBeNull());
const notice = () => document.querySelector(".notice")?.textContent ?? null;
const synced = () => act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const clearSet = (_a: unknown, foods: Record<string, Food>) => new StampedEligibleSet(
  Object.values(foods).filter((i) => i.status === "eats").map((i) => i.id),
  new Map(), foodRulesKey({ dietPrefs: { flags: [] } }), foodRulesEpoch(),
);
const stamped = (ids: string[], marks: Record<string, RuleMark>,
  rulesKey = foodRulesKey({ dietPrefs: { flags: [] } }), sentences: Record<string, RuleMark> = {}) =>
  new StampedEligibleSet(ids, new Map(Object.entries(marks)), rulesKey, foodRulesEpoch(),
    undefined, undefined, undefined, new Map(Object.entries(sentences)));
const PEANUT: RuleMark = { verdict: "blocked", reason: "has peanut, which your rules exclude." };
const UNCHECKED: RuleMark = { verdict: "unknown", reason: "could not be checked against your food rules." };
const pbReason = "Peanut butter has peanut, which your rules exclude.";
const remOats = /Remove Oats from Favorites/;
const undo = () => act(async () => { fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" })); });
let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
const setVis = (next: DocumentVisibilityState) => act(() => { visibility = next; document.dispatchEvent(new Event("visibilitychange")); });
const clock = () => {
  let now = 1_000_000; vi.spyOn(Date, "now").mockImplementation(() => now);
  return {
    set: (ms: number) => { now += ms; },
    tick: async (ms: number) => { now += ms; await act(() => vi.advanceTimersByTimeAsync(ms)); },
  };
};
beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  membership.set.mockReset().mockResolvedValue({ truncated: false });
  hide.can.mockClear(); hide.hide.mockClear(); hide.unhide.mockClear();
  eligible.load.mockReset().mockImplementation(async (a: unknown, f: Record<string, Food>) => clearSet(a, f));
  seed(makeFood({ note: "fine in the morning" }), mk("rice", "Rice", { status: "neutral", note: "hurt on 9/12" }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); visibility = "visible"; });

describe("MyFoods gestures, footers, star and drag style", () => {
  it("takes each food of the name off Favorites at once when one goes on Avoid", async () => {
    vi.mocked(saveFoodEdits).mockResolvedValue({ saved: { note: false, role: false, nutrition: false }, syncing: false, membership: null });
    seed(mk("label-bar", "Protein bar", { ownLabel: true, note: "Fine" }), mk("mint-bar", "Protein bar, mint"), mk("rice", "Rice"));
    render(<AvoidFoods />); tap("Add a food to avoid"); tap("Something else…");
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Protein bar" } });
    fireEvent.change(screen.getByLabelText("Protein g"), { target: { value: "20" } });
    tap("Add to my foods"); await flush();
    const bars = Object.values(seeded.foods).filter((f) => f.name === "Protein bar");
    expect(bars.map((f) => [f.status, f.note])).toEqual([["avoid", "Fine"], ["avoid", undefined]]);
    expect(seeded.foods["mint-bar"].status).toBe("avoid");
    expect([seeded.foods.rice.status, vi.mocked(saveFoodEdits).mock.lastCall?.[0]]).toEqual(["eats", expect.objectContaining({ id: bars[1].id })]);
  });

  it("computes swipe decisions, drag styles, edit sheet, and swipe actions", async () => {
    expect([foodRowSwipeDecision(-100, 4), foodRowSwipeDecision(-200, 10)]).toEqual(["reveal", "remove"]);
    for (const [dx, dy] of [[-30, 0], [120, 0], [-200, 150]]) expect(foodRowSwipeDecision(dx, dy)).toBeNull();
    expect(removeDragStyle(0, 72)).toMatchObject({ opacity: 0, width: 72 });
    expect(removeDragStyle(36, 72)).toMatchObject({ opacity: 0.5, transform: "translate(6px, -50%)" });
    expect(removeDragStyle(72, 72)).toMatchObject({ opacity: 1, transform: "translate(0px, -50%)", width: 72 });
    expect(removeDragStyle(150, 72)).toMatchObject({ opacity: 1, width: 150 });
    render(<EatsFoods />); tap("Edit Oats"); expect(await screen.findByRole("button", { name: "Add to Avoid" })).toBeTruthy();
    cleanup(); render(<EatsFoods />);
    swipeTouch(btn("Edit Oats"), -30); swipeTouch(btn("Edit Oats"), -60, 160);
    fireEvent.pointerDown(btn("Edit Oats"), { pointerType: "touch", pointerId: 1, clientX: 300, clientY: 100 });
    fireEvent.pointerMove(btn("Edit Oats"), { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 102 });
    fireEvent.pointerCancel(btn("Edit Oats"), { pointerType: "touch", pointerId: 1 });
    await act(async () => {});
    expect([membership.set.mock.calls.length, btn(remOats).getAttribute("data-revealed"), seeded.foods.oats.status])
      .toEqual([0, "false", "eats"]);
    swipeTouch(btn("Edit Oats"), -100, 6); await act(async () => {});
    expect([btn(remOats).getAttribute("data-revealed"), membership.set.mock.calls.length]).toEqual(["true", 0]);
    fireEvent.click(btn("Edit Oats"), { detail: 1 }); expect(screen.queryByRole("button", { name: "Add to Avoid" })).toBeNull();
    swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    expect(membership.set).toHaveBeenCalledTimes(1);
    expect(membership.set.mock.calls[0].slice(0, 2)).toEqual(["Oats", null]);
    expect(seeded.foods.oats).toMatchObject({ status: "neutral", note: "fine in the morning" });
  });

  it("handles accessible Remove button, 6-row cap, Avoid footer parity, and stable favorite star", async () => {
    const { container } = render(<EatsFoods />);
    const footer = container.querySelector<HTMLElement>("[data-list-footer]")!;
    const add = footer.querySelector<HTMLElement>("[data-category-add]")!;
    expect([add.getAttribute("aria-label"), footer.getAttribute("data-split"), footer.lastElementChild])
      .toEqual(["Add a favorite food", "false", add]);
    expect(container.querySelector("[data-show-all]")).toBeNull();
    const star = btn("Star Oats"), row = star.closest<HTMLElement>("[data-food-row]")!, rem = btn(remOats);
    expect(star.compareDocumentPosition(rem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rem.className).toMatch(/remove/); expect(star.className).not.toMatch(/remove|revealed/);
    const before = { cls: star.className, idx: [...row.children].indexOf(star) };
    for (let i = 0; i < 10; i += 1) {
      fireEvent.pointerDown(star, { pointerType: "touch", pointerId: 1, clientX: 320, clientY: 100 });
      fireEvent.pointerUp(star, { pointerType: "touch", pointerId: 1, clientX: 320, clientY: 100 });
      star.focus(); fireEvent.click(star, { detail: 1 }); await act(async () => {});
      expect([rem.getAttribute("data-revealed"), row.getAttribute("data-open"), star.className, [...row.children].indexOf(star)])
        .toEqual(["false", "false", before.cls, before.idx]);
    }
    const toggle = btn("Edit favorites list");
    expect(toggle.className).toContain("min-h-11"); tap("Edit favorites list");
    expect([toggle.getAttribute("aria-pressed"), rem.getAttribute("data-revealed"), rem.className.includes("min-h-11")])
      .toEqual(["true", "true", true]);
    tap(remOats); await act(async () => {}); expect(membership.set).toHaveBeenCalledTimes(1);
    cleanup(); seed(...Array.from({ length: 8 }, (_, i) => mk(`oat-${i}`, `Oat ${i}`)));
    const many = render(<EatsFoods />).container, showAll = many.querySelector<HTMLElement>("[data-show-all]")!;
    expect(showAll.textContent).toContain("Show all 8");
    expect(many.querySelectorAll('[data-category-add][aria-label="Add a favorite food"]')).toHaveLength(1);
    fireEvent.click(showAll);
    expect([showAll.getAttribute("aria-expanded"), showAll.textContent?.includes("Show fewer")]).toEqual(["true", true]);
    cleanup(); seed(mk("garlic", "Garlic", { status: "avoid" }));
    const avoid = render(<AvoidFoods />).container, aFooter = avoid.querySelector<HTMLElement>("[data-list-footer]");
    const eFooter = render(<EatsFoods />).container.querySelector<HTMLElement>("[data-list-footer]");
    expect(aFooter?.querySelector("[data-category-add]")?.getAttribute("aria-label")).toBe("Add a food to avoid");
    expect(aFooter?.className).toBe(eFooter?.className);
    expect(aFooter?.querySelector("[data-category-add]")?.className).toBe(eFooter?.querySelector("[data-category-add]")?.className);
    expect(within(avoid).getByRole("heading", { name: "Can't eat right now" })).toBeTruthy();
  });
});

describe("MyFoods membership feedback and superseding writes", () => {
  it("supports Undo, rolls back failures without haptic, and guards newer local moves on Eats and Avoid", async () => {
    const vibrate = stubVibrate();
    render(<EatsFoods />); swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    expect(screen.getByRole("status").textContent).toContain("Oats removed from Favorites."); await undo();
    expect(membership.set.mock.calls[1].slice(0, 2)).toEqual(["Oats", "eats"]);
    expect(seeded.foods.oats).toMatchObject({ status: "eats", note: "fine in the morning" });
    cleanup(); vibrate.mockClear(); membership.set.mockImplementationOnce(async () => { throw new Error("offline"); });
    render(<EatsFoods />); swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    expect(screen.getByRole("alert").querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
    expect(seeded.foods.oats).toMatchObject({ status: "eats", note: "fine in the morning" }); expect(vibrate).not.toHaveBeenCalled();
    cleanup(); render(<EatsFoods />); tap("Edit Oats");
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Add to Avoid" })); });
    expect(seeded.foods.oats.status).toBe("avoid"); await undo();
    expect(seeded.foods.oats.status).toBe("eats"); expect(membership.set.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Oats", "eats"]);
    cleanup(); let failFirst!: (e: Error) => void;
    membership.set.mockImplementationOnce(() => new Promise((_r, rej) => { failFirst = rej; }));
    render(<EatsFoods />); swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    seeded.foods = { ...seeded.foods, oats: { ...seeded.foods.oats, status: "avoid" } };
    await act(async () => { failFirst(new Error("offline")); }); await act(async () => {});
    expect([seeded.foods.oats.status, Boolean(screen.getByRole("alert"))]).toEqual(["avoid", true]);
    cleanup(); seed(mk("garlic", "Garlic", { status: "avoid", note: "hurt on 9/12" }));
    render(<AvoidFoods />); tap("Edit Garlic");
    membership.set.mockImplementationOnce(async () => ({ truncated: false }))
      .mockImplementationOnce(async () => { throw new Error("offline"); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Remove from Avoid" })); });
    await act(async () => {});
    expect(membership.set.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Garlic", null]);
    expect(seeded.foods.garlic).toMatchObject({ status: "avoid", note: "hurt on 9/12" }); expect(screen.getByRole("alert")).toBeTruthy();
    cleanup(); const onAvoidSaved = vi.fn();
    render(<AvoidFoods onAvoidSaved={onAvoidSaved} />); swipeTouch(btn("Edit Garlic"), -200, 8); await act(async () => {});
    expect(onAvoidSaved).toHaveBeenLastCalledWith(expect.objectContaining({ id: "garlic", status: "neutral" }));
    expect(screen.getByRole("status").textContent).toContain("Garlic removed from Avoid.");
    membership.set.mockImplementationOnce(async () => { throw new Error("offline"); });
    await undo(); await act(async () => {});
    expect(membership.set.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Garlic", "avoid"]);
    expect(seeded.foods.garlic.status).toBe("neutral");
  });

  const future = "2099-01-01T00:00:00.000Z";
  it.each<[string, boolean, Partial<Food> | null, boolean, string, string | null, boolean]>([
    ["superseded success settles quietly", false, null, true, "neutral", null, false],
    ["superseded failure after move skips rollback", true, { status: "avoid" }, true, "avoid", null, false],
    ["note edit still rolls back", true, { note: "crunchy", updatedAt: future }, false, "eats", "crunchy", true],
    ["superseded same-status skips rollback", true, { status: "neutral", updatedAt: future }, true, "neutral", null, false],
    ["no-op reservation still rolls back", true, null, true, "eats", null, true],
  ])("%s", async (_n, shouldFail, patch, reserve, status, note, expectAlert) => {
    let settle!: () => void;
    membership.set.mockImplementationOnce(() => new Promise((res, rej) => {
      settle = () => (shouldFail ? rej(new Error("offline")) : res({ truncated: false }));
    }));
    render(<EatsFoods />); swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    if (reserve) reserveFoodMembershipIntent("Oats");
    if (patch) seeded.foods = { ...seeded.foods, oats: { ...seeded.foods.oats, ...patch } };
    await act(async () => { settle(); }); await act(async () => {});
    expect(seeded.foods.oats.status).toBe(status);
    if (note) expect(seeded.foods.oats.note).toBe(note);
    if (!shouldFail) {
      expect([screen.queryByRole("button", { name: "Undo" }), screen.queryByText("Oats removed from Favorites.")]).toEqual([null, null]);
    } else if (!expectAlert) expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores Undo once the row moved on", async () => {
    render(<EatsFoods />); swipeTouch(btn("Edit Oats"), -200, 8); await act(async () => {});
    seeded.foods = { ...seeded.foods, oats: { ...seeded.foods.oats, status: "avoid" } };
    const calls = membership.set.mock.calls.length; await undo();
    expect([membership.set.mock.calls.length, seeded.foods.oats.status]).toEqual([calls, "avoid"]);
  });
});

describe("MyFoods rule marks", () => {
  const baseFoods = () => [makeFood(), mk("pb", "Peanut butter", { role: "fat" }), mk("bar", "Mystery bar")];
  beforeEach(() => { seed(...baseFoods()); eligible.load.mockReset(); });

  it("renders marks, describes Edit, keeps row tappable, and handles loading/error/unjudged", async () => {
    eligible.load.mockResolvedValue(stamped(["oats"], { pb: PEANUT, bar: UNCHECKED }));
    render(<EatsFoods />); await waitPb();
    expect([markAttr("Peanut butter"), markAttr("Mystery bar"), markAttr("Oats"), notice()]).toEqual(["blocked", "unknown", null, null]);
    expect(rowEl("Peanut butter").textContent).toContain("Off your rules");
    expect(rowEl("Peanut butter").textContent).toContain(pbReason);
    expect(rowEl("Mystery bar").textContent).toContain("Mystery bar could not be checked against your food rules.");
    const edit = btn("Edit Peanut butter");
    expect(document.getElementById(edit.getAttribute("aria-describedby")!)?.textContent).toContain(pbReason);
    expect(btn("Edit Mystery bar").getAttribute("aria-describedby")).not.toBe(edit.getAttribute("aria-describedby"));
    expect(btn("Edit Oats").hasAttribute("aria-describedby")).toBe(false);
    tap("Edit Peanut butter"); expect(await screen.findByRole("dialog")).toBeTruthy();
    for (const [setup, expectedNotice, checkUnjudged] of [
      [() => eligible.load.mockImplementation(() => new Promise(() => {})), EATS_RULES_FIRST_CHECK, false],
      [() => eligible.load.mockRejectedValue(new Error("offline")), EATS_RULES_UNCHECKED, false],
      [() => eligible.load.mockResolvedValue(stamped([], { pb: UNCHECKED, bar: UNCHECKED }, "unjudged-diet-flags")),
        EATS_RULES_UNCHECKED, true],
    ] as const) {
      cleanup(); setup(); render(<EatsFoods />); await waitFor(() => expect(notice()).toBe(expectedNotice));
      expect(document.querySelectorAll(".notice")).toHaveLength(1);
      if (checkUnjudged) expect([markAttr("Oats"), rowEl("Oats").textContent?.includes(EATS_NOT_CHECKED)]).toEqual(["unknown", true]);
      else expect(document.querySelector("[data-rule-mark]")).toBeNull();
    }
  });

  it("keeps a known block while the diet choices cannot be judged", async () => {
    eligible.load.mockResolvedValue(stamped([], { pb: PEANUT, bar: UNCHECKED }, "unjudged-diet-flags"));
    render(<EatsFoods />); await waitPb();
    expect([markAttr("Peanut butter"), markAttr("Mystery bar"), markAttr("Oats"), notice()])
      .toEqual(["blocked", "unknown", "unknown", EATS_RULES_UNCHECKED]);
    expect(rowEl("Peanut butter").textContent).toContain(pbReason);
  });

  it("refetches on input change, keeps stale marks on 429, refreshes every 2m, and drops on rule change", async () => {
    const time = clock(); eligible.load.mockResolvedValueOnce(stamped(["oats", "bar"], { pb: PEANUT }));
    render(<EatsFoods />); await waitPb(); synced(); synced(); expect(eligible.load).toHaveBeenCalledTimes(1);
    seeded.foods = { ...seeded.foods, rice: mk("rice", "Rice") };
    eligible.load.mockRejectedValue(new Error("429")); synced();
    await waitFor(() => expect(eligible.load).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(btn("Edit Rice")).toBeTruthy());
    expect([markAttr("Peanut butter"), markAttr("Rice"), markAttr("Oats")])
      .toEqual(["blocked", "unknown", null]);
    expect([notice(), rowEl("Rice").textContent?.includes(EATS_NOT_CHECKED)]).toEqual([EATS_RULES_STALE, true]);
    synced(); expect(eligible.load).toHaveBeenCalledTimes(2);
    time.set(ELIGIBLE_RETRY_MS + 1);
    eligible.load.mockResolvedValueOnce(stamped(["oats", "bar", "rice"], { pb: PEANUT })); synced();
    await waitFor(() => expect(notice()).toBeNull()); expect(markAttr("Rice")).toBeNull();
    cleanup(); seed(...baseFoods()); eligible.load.mockReset().mockResolvedValue(stamped(["oats", "bar"], { pb: PEANUT }));
    render(<EatsFoods />); await waitPb(); time.set(60_000); synced(); expect(eligible.load).toHaveBeenCalledTimes(1);
    time.set(ELIGIBLE_REFRESH_MS - 60_000 + 1);
    eligible.load.mockResolvedValue(stamped(["oats", "bar", "pb"], {})); synced();
    await waitFor(() => expect(document.querySelector("[data-rule-mark]")).toBeNull());
    synced(); expect(eligible.load).toHaveBeenCalledTimes(2);
    cleanup(); let finish!: (v: unknown) => void;
    eligible.load.mockReset().mockResolvedValueOnce(stamped(["oats"], { pb: PEANUT }));
    render(<EatsFoods />); await waitPb();
    eligible.load.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    act(() => { noteFoodRulesChanged(); });
    await waitFor(() => expect(document.querySelector("[data-rule-mark]")).toBeNull());
    expect(notice()).toBe(EATS_RULES_CHECKING);
    finish(stamped(["oats", "pb"], { bar: UNCHECKED }));
    await waitFor(() => expect(markOf("Mystery bar")).not.toBeNull());
    expect([markAttr("Peanut butter"), notice()]).toEqual([null, null]);
  });

  it("polls visible list every 2m (pauses hidden/unmounted) and retries unjudged after 30s then 2m", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const time = clock(); eligible.load.mockResolvedValue(stamped(["oats", "bar"], { pb: PEANUT }));
    const view = render(<EatsFoods />); await flush(); expect(eligible.load).toHaveBeenCalledTimes(1);
    await time.tick(ELIGIBLE_REFRESH_MS - 1_000); expect(eligible.load).toHaveBeenCalledTimes(1);
    eligible.load.mockResolvedValue(stamped(["oats", "bar", "pb"], {}));
    await time.tick(1_000); await flush();
    expect([eligible.load.mock.calls.length, document.querySelector("[data-rule-mark]")]).toEqual([2, null]);
    await setVis("hidden"); await time.tick(3 * ELIGIBLE_REFRESH_MS); expect(eligible.load).toHaveBeenCalledTimes(2);
    await setVis("visible"); await flush(); expect(eligible.load).toHaveBeenCalledTimes(3);
    await time.tick(ELIGIBLE_REFRESH_MS); await flush(); expect(eligible.load).toHaveBeenCalledTimes(4);
    view.unmount(); await time.tick(3 * ELIGIBLE_REFRESH_MS); expect(eligible.load).toHaveBeenCalledTimes(4);
    vi.useRealTimers(); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    eligible.load.mockReset().mockResolvedValue(stamped([], { bar: UNCHECKED }, "unjudged-diet-flags"));
    render(<EatsFoods />); await flush(); expect(eligible.load).toHaveBeenCalledTimes(1);
    await time.tick(UNJUDGED_RETRY_MS[0] - 1_000); expect(eligible.load).toHaveBeenCalledTimes(1);
    await time.tick(1_000); await flush(); expect(eligible.load).toHaveBeenCalledTimes(2);
    await time.tick(UNJUDGED_RETRY_MS[0]); expect(eligible.load).toHaveBeenCalledTimes(2);
    eligible.load.mockResolvedValue(stamped(["oats", "pb", "bar"], {}));
    await time.tick(UNJUDGED_RETRY_MS[1] - UNJUDGED_RETRY_MS[0]); await flush();
    expect(eligible.load).toHaveBeenCalledTimes(3);
    await time.tick(10 * 60_000);
    expect([eligible.load.mock.calls.length, document.querySelector("[data-rule-mark]"), notice()]).toEqual([3, null, null]);
  });

  it("uses server sentences verbatim, validates eligibleLocalSentences, and scopes eatsRuleMark to Eats", async () => {
    const sent = "Smooth peanut butter (store brand) has peanut, which your rules exclude.";
    const sentMap = { pb: { verdict: "blocked" as const, reason: sent } };
    eligible.load.mockResolvedValue(stamped(["oats"], { pb: PEANUT, bar: UNCHECKED }, undefined, sentMap));
    render(<EatsFoods />); await waitPb();
    expect(rowEl("Peanut butter").textContent).toContain(sent);
    expect(rowEl("Peanut butter").textContent).not.toContain("Peanut butter has peanut");
    expect(rowEl("Mystery bar").textContent).toContain("Mystery bar could not be checked against your food rules.");
    const foods = Object.fromEntries([...baseFoods(), mk("gum", "Gum")].map((f) => [f.id, f]));
    const refs = Object.fromEntries(Object.keys(foods).map((k) => [k, { userRefId: `r-${k}` }])) as
      unknown as Parameters<typeof eligibleLocalSentences>[1];
    expect([...eligibleLocalSentences(foods, refs, [
      { refId: "r-pb", verdict: "blocked", mark: { verdict: "blocked", reason: pbReason } },
      { refId: "r-bar", verdict: "unknown", mark: { verdict: "unknown", reason: "" } },
      { refId: "r-gum", verdict: "unknown", mark: { verdict: "blocked", reason: "Gum is excluded." } },
      { refId: "r-oats", verdict: "blocked", mark: { verdict: "blocked", reason: "Oats is excluded." } },
    ], new Set(["oats"]))]).toEqual([["pb", { verdict: "blocked", reason: pbReason }]]);
    const view = { marks: new Map([["pb", PEANUT]]) };
    expect(eatsRuleMark(foods.pb, view)).toEqual({ verdict: "blocked", reason: pbReason });
    expect([eatsRuleMark(mk("pb", "Peanut butter", { status: "neutral" }), view),
      eatsRuleMark(foods.oats, view), eatsRuleMark(foods.pb, undefined)]).toEqual([null, null, null]);
  });
});
