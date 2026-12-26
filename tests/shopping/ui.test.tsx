// @vitest-environment jsdom
/** The Shop page's two sections with real rows: adding, amounts, notes, stock at home, and a plan that is bought week by week. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import ShoppingView from "@/components/ShoppingView";
import { rowMeta } from "@/components/ShoppingRow";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { currentWindow, currentWindowChecked, localToday } from "@/lib/shopping/labels";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { usesMetric } from "@/lib/shopping/week/foods";
import { boughtByWeek, rowVersion, shopRows } from "@/lib/shopping/week/rows";
import {
  btn, chk, clickBtn, fill, fTxt, held, lbl, mkLine, mkPantry, mkPeriod, mkPlanLine, mkWindow, openCart, PERIOD, qBtn, qTxt, rgn, tap,
  txt, viewActions, viewProps,
} from "./_s3_ui";

const today = localToday(), d = (n: number) => addDays(today, n);
type Over = NonNullable<Parameters<typeof viewProps>[0]> & { purchaseWindows?: ShoppingPurchaseWindow[] };
/** The page gives the view its rows as `shopRows` makes them. */
const withRows = ({ purchaseWindows = [], ...over }: Over) => {
  const props = viewProps(over);
  return { ...props, lines: shopRows(props.period, props.lines, purchaseWindows, today) };
};
const rv = (over: Over = {}) => {
  const props = withRows(over), v = render(<ShoppingView {...props} />);
  return { ...v, props, again: (next: Over) => v.rerender(<ShoppingView {...withRows({ ...over, actions: props.actions, onKitchen: props.onKitchen, ...next })} />) };
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("adding", () => {
  it.each([[[], "Soap, Rice", ["Soap", "Rice"], "2 items added."], [[mkPlanLine()], "Beans, Rice", ["Rice"], "Rice added."],
    [[], "Soap", ["Soap"], "Soap added."]] as const)("sends what is typed in one go, without what is listed (%#)", async (lines, typed, sent, said) => {
    const actions = viewActions(); rv({ lines: [...lines], actions }); fill("Add something else", typed); clickBtn("Add");
    await waitFor(() => expect(actions.addItems.mock.calls).toEqual([[[...sent]]]));
    expect([await fTxt(said), lbl("Add something else").value]).toEqual([expect.anything(), ""]);
  });
  it("keeps the words when they did not save, and what was typed while they did", async () => {
    const actions = viewActions({ addItems: vi.fn().mockRejectedValue(new Error("Those items did not save. Try again.")) });
    rv({ actions }); fill("Add something else", "Soap"); clickBtn("Add");
    expect([await fTxt("Those items did not save. Try again."), lbl("Add something else").value]).toEqual([expect.anything(), "Soap"]); cleanup();
    const add = held<void>(), slow = viewActions({ addItems: vi.fn().mockReturnValue(add.promise) });
    rv({ actions: slow }); fill("Add something else", "Soap"); clickBtn("Add");
    await waitFor(() => expect(slow.addItems).toHaveBeenCalledWith(["Soap"]));
    fill("Add something else", "Rice"); add.resolve(); await fTxt("Soap added."); expect(lbl("Add something else").value).toBe("Rice");
  });
});

describe("what a row says", () => {
  it("shows pounds and ounces to a US account, grams and kilos to a metric one", () => {
    const lines = [mkPlanLine({ needGrams: 907, buyGrams: 907 }), mkPlanLine({ id: "l2", name: "Oats", needGrams: 200, buyGrams: null })];
    const us = usesMetric({ countryCode: "US", weightUnit: "lb" }), uk = usesMetric({ countryCode: "GB", weightUnit: "lb" });
    const v = rv({ lines, metric: us }); expect([txt("2 lb · for 1 meal"), txt("8 oz · for 1 meal")]).toBeTruthy();
    v.again({ metric: uk }); expect([txt("910 g · for 1 meal"), txt("200 g · for 1 meal"), qTxt(/\b(?:lb|oz)\b/)]).toEqual([expect.anything(), expect.anything(), null]);
  });
  it("counts what the kitchen covers, each meal once, and the note, and guesses no amount", () => {
    const use = (localDate: string, slotId: string) => ({ ...mkPlanLine().sources[0], localDate, slotId });
    const sources = [use("2026-09-28", "dinner"), use("2026-09-28", "dinner"), use("2026-09-29", "dinner")];
    const cooked = { ...mkPlanLine().identity!, purchaseState: "cooked" as const };
    expect([rowMeta(mkPlanLine({ needGrams: 500, confirmedStockGrams: 200, buyGrams: null, sources, note: "the big bag" })),
      rowMeta(mkPlanLine({ identity: cooked, needGrams: null, buyGrams: null, purchaseConversionStatus: "unknown" })),
      rowMeta(mkPlanLine({ needGrams: null, buyGrams: null, sources: [] })), rowMeta(mkLine())])
      .toEqual(["300 g · for 2 meals · the big bag", "Raw weight unknown · for 1 meal", null, null]);
  });
  it("saves a note, keeps the words when it fails, and clears it with an empty box", async () => {
    const line = mkLine({ name: "Soap" }), actions = viewActions(); actions.patchLine.mockRejectedValueOnce(new Error("Could not reach shopping"));
    const v = rv({ lines: [line], actions }); clickBtn("Details for Soap"); expect(btn("Save note").disabled).toBe(true);
    fill("Note", "Large bottle"); clickBtn("Save note"); await fTxt("Could not reach shopping"); expect(lbl("Note").value).toBe("Large bottle");
    clickBtn("Save note"); await waitFor(() => expect(btn("Save note").getAttribute("data-status")).toBe("success"));
    expect([actions.patchLine.mock.lastCall, qTxt("Could not reach shopping")]).toEqual([[line, { note: "Large bottle" }], null]);
    v.again({ lines: [{ ...line, note: "Large bottle", revision: 2 }] });
    expect([lbl("Note").value, btn("Save note").disabled]).toEqual(["Large bottle", true]);
    fill("Note", ""); clickBtn("Save note"); await waitFor(() => expect(actions.patchLine.mock.lastCall![1]).toEqual({ note: null }));
  });
  it("renames what was typed in, never to nothing, and not a food of the plan", async () => {
    const line = mkLine({ name: "Soap" }), actions = viewActions(); rv({ lines: [line, mkPlanLine({ id: "l2" })], actions });
    clickBtn("Details for Beans"); expect(screen.queryByLabelText("Name")).toBeNull();
    clickBtn("Details for Soap"); fill("Name", "  "); clickBtn("Save name"); await fTxt("Type a name first.");
    fill("Name", " Dish soap "); clickBtn("Save name");
    await waitFor(() => expect(actions.patchLine.mock.calls).toEqual([[line, { name: "Dish soap" }]]));
  });
  it("says that nothing is left to buy when the kitchen covers it", () => {
    expect(rowMeta(mkPlanLine({ needGrams: 300, confirmedStockGrams: 300, buyGrams: 0 }))).toBe("You have enough · for 1 meal");
  });
});

describe("what is at home already", () => {
  const line = mkPlanLine({ needGrams: 300, confirmedStockGrams: 300, buyGrams: 0 });
  it("starts from what the pantry holds, not from the part this list uses", async () => {
    const actions = viewActions(), pantry = (...items: PantryItem[]) => ({ lines: [line], pantry: items, actions });
    const v = rv(pantry(mkPantry({ confirmedGrams: 1000 }))); clickBtn("Details for Beans");
    expect(lbl("Have already (grams)").value).toBe("1000"); clickBtn("Confirm");
    await waitFor(() => expect(actions.confirmPantry).toHaveBeenCalledWith(line, 1000));
    v.again(pantry(mkPantry({ confirmedGrams: 800, revision: 2 }))); expect(lbl("Have already (grams)").value).toBe("800");
    v.again(pantry()); expect([lbl("Have already (grams)").value, btn("Confirm").disabled]).toEqual(["", true]);
  });
  it("asks about an old amount in the kitchen, and here when the kitchen does not hold the food", () => {
    const old = `${d(-15)}T12:00:00Z`, stale = mkPlanLine({ pantryCheck: { staleGrams: 300, confirmedAt: old, prompt: "Still have Beans?" } });
    const v = rv({ lines: [stale], pantry: [mkPantry({ id: "k1", confirmedAt: old })] }), check = "Confirm or update pantry stock for Beans";
    clickBtn(check); expect(v.props.onKitchen).toHaveBeenCalledWith("k1");
    v.again({ pantry: [] }); clickBtn(check);
    expect([vi.mocked(v.props.onKitchen).mock.calls.length, lbl("Have already (grams)")]).toEqual([1, expect.anything()]);
  });
});

describe("a plan that is bought week by week", () => {
  const month = mkPeriod("p1", d(-3), d(27), "Month"), beans = mkPlanLine({ needGrams: 1000, buyGrams: 1000 }), soap = mkLine({ id: "l2", name: "Soap" });
  const weeks = (one: Partial<ShoppingPurchaseWindow> = {}, two: Partial<ShoppingPurchaseWindow> = {}) => [
    mkWindow("w1", d(-3), d(3), { needGrams: 400, buyGrams: 400, ...one }), mkWindow("w2", d(4), d(10), { needGrams: 600, buyGrams: 600, ...two })];
  const view = (over: Over = {}) => rv({ period: month, lines: [beans, soap], purchaseWindows: weeks(), ...over });
  const left = () => rgn("This week's groceries").querySelector("h2")!.textContent;
  const ticked = { purchaseWindows: weeks({ checked: true, revision: 2 }) };

  it("takes this week's part, else the first one to come, and none for a line bought once", () => {
    const at = (day: string) => currentWindow("l1", weeks().reverse(), day)?.id ?? null;
    expect([at(d(-9)), at(today), at(d(4)), at(d(40)), currentWindow("other", weeks(), today), currentWindowChecked("l1", weeks({ checked: true }), today)])
      .toEqual(["w1", "w1", "w2", "w2", null, true]);
  });
  it("ticks this week's part of a planned item, and the whole of one typed in", async () => {
    const v = view({ purchaseWindows: weeks({}, { checked: true }) }); expect(left()).toBe("2 left");
    await act(async () => { tap(chk("Beans, to buy")); }); await act(async () => { tap(chk("Soap, to buy")); });
    const { patchWindow, patchLine } = v.props.actions as ReturnType<typeof viewActions>;
    expect([patchWindow.mock.calls, patchLine.mock.calls]).toEqual([[[weeks()[0], true]], [[soap, { checked: true }]]]);
    v.again(ticked); expect(left()).toBe("1 left");
  });
  it("shows this week's amount, not the whole month's", () => {
    view({ lines: [beans], metric: true }); expect([qTxt(/^400 g/), qTxt(/^1 kg/)]).toEqual([expect.anything(), null]);
  });
  it("follows another phone that took this week's tick off again", async () => {
    const v = view(); await act(async () => { tap(chk("Beans, to buy")); });
    v.again(ticked); openCart(); expect(chk("Beans, in cart")).toBeTruthy();
    v.again({ purchaseWindows: weeks({ checked: false, revision: 3 }) }); expect(chk("Beans, to buy")).toBeTruthy();
  });
  it("sends a quick second tap with the revision that the first one got", async () => {
    const first = held<ShoppingPurchaseWindow>(), patchWindow = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(weeks()[0]);
    const v = view({ actions: viewActions({ patchWindow }) });
    await act(async () => { tap(chk("Beans, to buy")); }); openCart(); await act(async () => { tap(chk("Beans, in cart")); });
    v.again(ticked); await act(async () => { first.resolve(ticked.purchaseWindows[0]); });
    expect(patchWindow.mock.calls.map(([w, checked]) => [w.revision, checked])).toEqual([[1, true], [2, false]]);
  });
  it("ticks the item itself on a list shorter than a month, and keeps the ticks it has", async () => {
    const lines: ShoppingLine[] = [mkPlanLine({ checked: true, revision: 2 })], period = { ...PERIOD, startDate: d(-3), endDate: d(3) };
    const v = rv({ period, lines, purchaseWindows: [mkWindow("w1", d(-3), d(3))] });
    openCart(); await act(async () => { tap(chk("Beans, in cart")); });
    const { patchWindow, patchLine } = v.props.actions as ReturnType<typeof viewActions>;
    expect([patchLine.mock.calls, patchWindow.mock.calls]).toEqual([[[lines[0], { checked: false }]], []]);
  });
  it("is a plan of 28 days or more, and only its planned foods have a part", () => {
    expect([d(26), d(27)].map((endDate) => boughtByWeek({ startDate: today, endDate }))).toEqual([false, true]); expect(boughtByWeek(null)).toBe(false);
    const [planned, typed] = shopRows(month, [beans, soap], weeks(), today);
    expect([planned.week?.id, rowVersion(planned), typed, rowVersion(typed)]).toEqual(["w1", "1:w1:1", soap, "1"]);
    expect(shopRows(month, [beans], [], today)).toEqual([beans]);
  });
  it("leaves out a food that only a later week needs, and shows the first week before the list starts", () => {
    const late = weeks().slice(1), next = { ...month, startDate: d(4), endDate: d(34) };
    expect([shopRows(month, [beans, soap], late, today).map((r) => r.name), shopRows(next, [beans], late, today).map((r) => r.week?.id)]).toEqual([["Soap"], ["w2"]]);
    expect(shopRows(month, [beans], late, d(4)).map((r) => r.name)).toEqual(["Beans"]);
  });
  it("offers to remove only what was typed in", () => {
    view(); clickBtn("Details for Beans"); clickBtn("Details for Soap");
    expect([qBtn("Remove Beans"), btn("Remove Soap"), screen.getAllByLabelText("Note").length]).toEqual([null, expect.anything(), 2]);
  });
});
