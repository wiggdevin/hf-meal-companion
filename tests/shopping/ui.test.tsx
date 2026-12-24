// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import ShoppingView from "@/components/ShoppingView";
import ShoppingPreview from "@/components/ShoppingPreview";
import { identityKey } from "@/lib/shopping/aggregate";
import { shoppingDate } from "@/lib/shopping/labels";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import {
  btn, cbx, chk, clickBtn, clickTab, DRAFT, emptyPv, fBtn, fill, fTxt, held, lbl,
  mkPlanLine, mkWindow, openPlan, PERIOD, qBtn, qLbl, qTxt, rgn, tap, txt, viewActions,
} from "./_s3_ui";

const rice = () => mkPlanLine({ id: "l2", name: "Rice",
  identity: { foodRefId: "f2", catalogFoodRevisionId: 2, purchaseState: "raw", variantKey: "plain" } });
const soap = () => mkPlanLine({ origin: "manual", category: "manual", identity: null, name: "Soap", sources: [] });
const rv = (over: { period?: ShoppingPeriod | null; lines?: ShoppingLine[]; initialDraft?: typeof DRAFT;
  actions?: ReturnType<typeof viewActions>; purchaseWindows?: ReturnType<typeof mkWindow>[] } = {}) => render(<ShoppingView
  period={over.period === undefined ? PERIOD : over.period} lines={over.lines ?? [mkPlanLine()]}
  initialDraft={over.initialDraft ?? DRAFT} actions={over.actions ?? viewActions()} purchaseWindows={over.purchaseWindows} />);
const rp = (cur: ShoppingLine[], pv: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  render(<ShoppingPreview current={cur} preview={emptyPv(pv) as never} onAccepted={vi.fn()} onCancel={vi.fn()} {...extra} />);
const soapView = (a: ReturnType<typeof viewActions>) => {
  const v = rv({ lines: [soap()], actions: a }); clickBtn("Details for Soap"); return v;
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("shopping UI", () => {
  it("keeps 7-day range/effort/variety/budget separate, area/currency optional, location on tap, rolling month, date sheet", async () => {
    const a = viewActions(); a.preview.mockResolvedValue(emptyPv()); rv({ actions: a }); clickBtn("Details for Beans");
    expect([txt("Need"), txt("Buy")]).toBeTruthy(); openPlan();
    expect([lbl("From").value, lbl("Through").value, lbl("Budget (optional)").value]).toEqual(["2026-09-27", "2026-10-03", ""]);
    expect([cbx("Cooking effort").textContent, cbx("List style").textContent, cbx("Variety").textContent])
      .toEqual([expect.stringContaining("Standard"), expect.stringContaining("Balanced"), expect.stringContaining("Balanced")]);
    cleanup(); rv({ period: null, lines: [], actions: a }); openPlan(); fill("Budget (optional)", "40");
    expect(btn("Preview changes").disabled).toBe(false); clickBtn("Preview changes");
    await waitFor(() => expect(a.preview).toHaveBeenCalledWith({ draft: { ...DRAFT, budgetAmount: 40 }, basket: [] }));
    expect(qLbl("Currency")).toBeNull(); cleanup();
    const getPos = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 39.7392, longitude: -104.9903 } } as GeolocationPosition));
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: getPos } });
    rv({ period: null, lines: [] }); openPlan(); expect(getPos).not.toHaveBeenCalled(); clickBtn("Use my location");
    expect([getPos.mock.calls.length, lbl("Shopping area (optional)").value]).toEqual([1, "Near 39.74, -104.99"]); cleanup();
    rv({ period: null, lines: [], initialDraft: defaultShoppingDraft("2027-01-31", "America/Denver") }); openPlan(); clickBtn("Month");
    expect(lbl("Through").value).toBe("2027-02-27"); cleanup();
    rv({ period: null, lines: [] }); openPlan(); tap(lbl("From"));
    const sheet = screen.getByRole("dialog", { name: "From" });
    for (const n of ["Next month", /^Thursday 1 October 2026/, "Done"]) tap(within(sheet).getByRole("button", { name: n }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "From" })).toBeNull());
    expect([lbl("From").value, lbl("Through").value, lbl("From").textContent]).toEqual(["2026-10-01", "2026-10-07", "1 Oct 2026"]);
  });
  it("supports multi-select meals, disables preview with none, gates accept, rebuilds basket, clears failed preview", async () => {
    const a = viewActions(); a.preview.mockResolvedValue(emptyPv()); const saved = { ...DRAFT, mealCoverage: ["meal-3", "meal-5"] };
    rv({ period: null, lines: [], initialDraft: saved, actions: a }); openPlan();
    expect([btn("Dinner").getAttribute("aria-pressed"), btn("Meal 5").getAttribute("aria-pressed")]).toEqual(["true", "true"]);
    clickBtn("Breakfast"); clickBtn("Snack"); clickBtn("Preview changes");
    await waitFor(() => expect(a.preview).toHaveBeenCalledWith({
      draft: { ...saved, mealCoverage: ["meal-3", "meal-5", "breakfast", "snack"] }, basket: [],
    })); cleanup();
    const b = viewActions(); rv({ period: null, lines: [], initialDraft: { ...DRAFT, mealCoverage: ["dinner"] }, actions: b });
    openPlan(); clickBtn("Dinner"); expect([btn("Preview changes").disabled, b.preview.mock.calls.length]).toEqual([true, 0]); cleanup();
    const c = viewActions(); const accept = vi.fn().mockResolvedValue(undefined);
    c.preview.mockResolvedValue(emptyPv({ lines: [mkPlanLine({ id: "l2", name: "Rice" })], accept }));
    rv({ actions: c }); openPlan(); clickBtn("Preview changes"); await fTxt("Review the list change");
    expect([c.preview.mock.calls[0][0], accept.mock.calls.length]).toEqual([{ draft: DRAFT, basket: [mkPlanLine().identity] }, 0]);
    clickBtn("Keep current plan"); expect(accept).not.toHaveBeenCalled(); cleanup();
    const d = viewActions(); d.preview.mockResolvedValue(emptyPv()); const beans = mkPlanLine(); const r = rice();
    const v = rv({ lines: [beans], actions: d });
    v.rerender(<ShoppingView period={{ ...PERIOD, revision: 2 }} lines={[beans, r]} initialDraft={DRAFT} actions={d} />);
    await waitFor(() => expect(btn("Details for Rice")).toBeTruthy()); clickBtn("Details for Beans"); clickBtn("Details for Rice");
    expect(screen.getAllByLabelText("Use in next plan", { selector: "input" })).toHaveLength(2);
    openPlan(); clickBtn("Preview changes");
    await waitFor(() => expect(d.preview).toHaveBeenCalledWith({ draft: DRAFT, basket: [beans.identity, r.identity] })); cleanup();
    const e = viewActions(); e.preview.mockResolvedValueOnce(emptyPv()).mockRejectedValueOnce(new Error("Rules changed"));
    rv({ actions: e }); openPlan(); clickBtn("Preview changes"); await fTxt("Review the list change"); clickBtn("Preview changes");
    await fTxt("Rules changed"); expect(qBtn("Accept plan and list")).toBeNull(); cleanup();
    const f = viewActions(); f.preview.mockResolvedValue(emptyPv());
    rv({ actions: f }); clickBtn("Details for Beans"); tap(lbl("Use in next plan")); openPlan(); clickBtn("Preview changes");
    await waitFor(() => expect(f.preview).toHaveBeenCalledWith({ draft: DRAFT, basket: [] }));
  });
  it("handles quick-add batching/dedupe/failure/in-flight typing and preview loss/lock/pantry/JD-006 guards", async () => {
    for (const [lines, typed, sent, toast] of [[[], "Soap, Rice", ["Soap", "Rice"], "2 items added."],
      [[mkPlanLine()], "Beans, Rice", ["Rice"], "Rice added."], [[], "Soap", ["Soap"], "Soap added."]] as const) {
      const a = viewActions(); rv({ lines: [...lines], actions: a }); fill("Add something else", typed); clickBtn("Add");
      await waitFor(() => expect(a.addItems).toHaveBeenCalledWith([...sent]));
      expect([await fTxt(toast), lbl("Add something else").value]).toEqual([expect.anything(), ""]); cleanup();
    }
    const fail = viewActions(); fail.addItems.mockRejectedValue(new Error("Those items did not save. Try again."));
    rv({ lines: [], actions: fail }); fill("Add something else", "Soap"); clickBtn("Add");
    expect([await fTxt("Those items did not save. Try again."), lbl("Add something else").value])
      .toEqual([expect.anything(), "Soap"]); cleanup();
    const add = held<void>(); const inf = viewActions(); inf.addItems.mockReturnValue(add.promise);
    rv({ lines: [], actions: inf }); fill("Add something else", "Soap"); clickBtn("Add");
    await waitFor(() => expect(inf.addItems).toHaveBeenCalledWith(["Soap"]));
    fill("Add something else", "Rice"); add.resolve(); await waitFor(() => expect(qTxt("Soap added.")).toBeTruthy());
    expect(lbl("Add something else").value).toBe("Rice"); cleanup();
    const r = rice();
    rp([{ ...soap(), id: "manual", checked: true, note: "large" }], {});
    expect([txt(/a manual item, bought mark or note would be lost/), btn("Accept plan and list").disabled])
      .toEqual([expect.anything(), true]); cleanup();
    rp([mkPlanLine()], { period: { ...PERIOD, lockMode: "ingredients" }, lines: [mkPlanLine(), r] });
    expect([txt(/Rice: outside the selected basket/), btn("Accept plan and list").disabled]).toEqual([expect.anything(), true]); cleanup();
    rp([mkPlanLine()], { period: { ...PERIOD, lockMode: "ingredients" }, lines: [mkPlanLine(), r] },
      { basket: [mkPlanLine().identity!], confirmedPantry: [r.identity!] });
    expect([qTxt(/Rice: outside the selected basket/), btn("Accept plan and list").disabled]).toEqual([null, false]); cleanup();
    rp([mkPlanLine({ checked: true, needGrams: 500 })],
      { lines: [mkPlanLine({ checked: false, needGrams: 700 })], issues: ["Purchase conversion is estimated."], blockingIssues: [] });
    expect([txt("Purchase conversion is estimated."), btn("Accept plan and list").disabled]).toEqual([expect.anything(), false]); cleanup();
    const bought = mkPlanLine({ checked: true, needGrams: 500, confirmedStockGrams: 200, buyGrams: null });
    rp([bought], { lines: [{ ...bought, checked: false, confirmedStockGrams: 0 }], blockingIssues: [] });
    expect([txt(/Beans: the bought mark comes off.* 200 g more to buy\./), btn("Accept plan and list").disabled])
      .toEqual([expect.anything(), false]); cleanup();
    rp([bought], { lines: [{ ...bought, checked: false }], blockingIssues: [] });
    expect([txt(/a bought mark would reset without increased need/), btn("Accept plan and list").disabled])
      .toEqual([expect.anything(), true]);
  });
  it("names the pinned ingredients that a plan could not use", () => {
    rp([mkPlanLine({ pinned: true })], { unmetPins: [identityKey(mkPlanLine().identity!), "other"] });
    expect(within(screen.getByText("Pins not met").closest("[role=alert]") as HTMLElement).getAllByRole("listitem").map((el) => el.textContent))
      .toEqual(["Beans", "A pinned ingredient"]);
  });
  it("lets a replan be accepted when a bought item's amount is unknown, and says the mark comes off", () => {
    const unknown = mkPlanLine({ checked: true, needGrams: null, buyGrams: null, purchaseConversionStatus: "unknown" });
    for (const [was, next, why] of [[null, null, "the amount to buy is unknown"], [500, null, "the amount to buy is unknown"],
      [null, 500, "the amount you bought was unknown"]] as const) {
      rp([{ ...unknown, needGrams: was }], { lines: [{ ...unknown, needGrams: next, checked: false }], blockingIssues: [] });
      expect([qTxt(/a bought mark would reset/), txt(`Beans: the bought mark comes off, because ${why}.`),
        btn("Accept plan and list").disabled]).toEqual([null, expect.anything(), false]); cleanup();
    }
  });
  it("deduplicates evidence, rounded shopping amounts, readable meal source references, " +
    "persisted weekly Buy, saves a check, and saves pins/stock/manual name/note", async () => {
    rp([], { lines: [mkPlanLine({ id: "tofu", name: "Tofu", needGrams: 220.4537, buyGrams: null }),
      mkPlanLine({ id: "oil", name: "Oil", needGrams: null, buyGrams: null })],
      issues: Array(7).fill("Raw purchase amount for Oil is unknown."),
      choices: [{ localDate: "2026-09-28", slotId: "meal-3", recipeName: "Stew", servingFraction: 1.0843 } as never] });
    expect([screen.getAllByText("Raw purchase amount for Oil is unknown.").length,
      txt("Tofu · 220.5 g needed · package amount to buy unknown"), txt("Oil · purchase amount unknown"),
      txt(/Meal 3: Stew · 1.08 servings/)]).toEqual([1, expect.anything(), expect.anything(), expect.anything()]); cleanup();
    const pvw = (s: string, e: string, needGrams: number, buyGrams: number) => ({
      window: { startDate: s, endDate: e, kind: "weekly" as const },
      lines: [{ lineId: "l1", needGrams, confirmedStockGrams: 0, buyGrams, checked: false, note: null, revision: 0 }],
    });
    rp([], { period: { ...PERIOD, endDate: "2026-10-10" }, lines: [mkPlanLine()],
      replenishment: [pvw("2026-09-27", "2026-10-03", 220.4537, 250), pvw("2026-10-04", "2026-10-10", 110.25, 125)] });
    expect([txt(/220.5 g needed · 250 g to buy/), txt(/110.3 g needed · 125 g to buy/),
      qTxt(/period totals until weekly purchases/)]).toEqual([expect.anything(), expect.anything(), null]); cleanup();
    const src = { ...mkPlanLine().sources[0], localDate: "2026-09-28", slotId: "meal-3",
      recipeRevisionId: "4a652c4d-1c1a-4505-a107-7a80e843b132", requiredGrams: 220.4537 };
    rv({ lines: [mkPlanLine({ needGrams: 220.4537, buyGrams: 219.999, packageGrams: 250.567, sources: [src] })] });
    clickBtn("Details for Beans"); expect([txt("220.5 g"), txt("220 g"), txt("Package 250.6 g")]).toBeTruthy();
    tap(txt("Needed for 1 planned use"));
    expect(screen.getByText((_, el) => el?.tagName === "LI"
      && el.textContent === `${shoppingDate("2026-09-28")} · Meal 3 · 220.5 g`)).toBeTruthy();
    expect(qTxt(/4a652c4d/)).toBeNull(); cleanup();
    const month = { ...PERIOD, endDate: "2026-10-26" };
    rv({ period: month, purchaseWindows: [mkWindow("w1", "2026-09-27", "2026-10-03", { needGrams: null, confirmedStockGrams: 23.456 })],
      actions: viewActions({ patchWindow: vi.fn().mockResolvedValue(undefined) }) });
    expect([screen.getAllByText("Amount unknown").length, txt("23.5 g confirmed stock allocated here.")])
      .toEqual([2, expect.anything()]); cleanup();
    const s2 = { ...mkPlanLine().sources[0], localDate: "2026-10-07", requiredGrams: 150 };
    rv({ period: month, lines: [mkPlanLine({ sources: [mkPlanLine().sources[0], s2], needGrams: 650, buyGrams: 650 })] });
    expect([rgn("Week 1").textContent, rgn("Week 2").textContent])
      .toEqual([expect.stringContaining("500 g needed"), expect.stringContaining("150 g needed")]); cleanup();
    const patchWindow = vi.fn().mockResolvedValue(undefined);
    const weekly = [mkWindow("w1", "2026-09-27", "2026-10-03", { needGrams: 500, confirmedStockGrams: 100, buyGrams: 400 }),
      mkWindow("w2", "2026-10-04", "2026-10-10", { needGrams: 150, buyGrams: 150 })];
    rv({ period: month, purchaseWindows: weekly, actions: viewActions({ patchWindow }) });
    expect([rgn("Week 1").textContent, rgn("Week 2").textContent])
      .toEqual([expect.stringContaining("400 g"), expect.stringContaining("150 g")]);
    tap(chk("Bought Beans for 2026-09-27")); await waitFor(() => expect(patchWindow).toHaveBeenCalledWith(weekly[0], { checked: true }));
    expect([await fTxt("Marked bought this week."), qBtn("Bought Beans")]).toEqual([expect.anything(), null]); cleanup();
    // A plan made in week 2 has no week 1 any more; week 2 keeps its number.
    rv({ period: month, purchaseWindows: weekly.slice(1), actions: viewActions({ patchWindow }) });
    expect(screen.getAllByRole("region", { name: /^Week/ }).map((el) => el.getAttribute("aria-label"))).toEqual(["Week 2"]); cleanup();
    const a = viewActions(); rv({ actions: a }); clickBtn("Details for Beans"); tap(lbl("Keep this ingredient in my plan"));
    await waitFor(() => expect(a.patchLine).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }), { pinned: true }));
    expect(await fTxt("Ingredient kept in plan.")).toBeTruthy(); fill("Have already (grams)", "100"); clickBtn("Confirm stock");
    await waitFor(() => expect(a.confirmPantry).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }), 100));
    expect(await fTxt("Stock confirmed.")).toBeTruthy(); cleanup();
    const b = viewActions(); soapView(b); expect(qLbl("Keep this ingredient in my plan")).toBeNull();
    fill("Item name", "Dish soap"); clickBtn("Save name");
    await waitFor(() => expect(b.patchLine).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }), { name: "Dish soap" }));
    const sn = btn("Save name"); await waitFor(() => expect(sn.getAttribute("data-status")).toBe("success"));
    expect([sn.textContent, sn.getAttribute("data-feedback-state"), btn("Save note").getAttribute("data-feedback-state")])
      .toEqual([expect.stringContaining("Saved"), "success", null]); cleanup();
    const c = viewActions(); c.patchLine.mockRejectedValueOnce(new Error("Could not reach shopping")); soapView(c);
    fill("Note", "Large bottle"); clickBtn("Save note");
    expect([await fTxt("Could not reach shopping"), lbl("Note").value, qTxt("Note saved.")])
      .toEqual([expect.anything(), "Large bottle", null]); cleanup();
    const d = viewActions(); const s = soap(); const v = soapView(d); fill("Note", "Large bottle"); clickBtn("Save note");
    await waitFor(() => expect(btn("Save note").getAttribute("data-status")).toBe("success"));
    v.rerender(<ShoppingView period={PERIOD} lines={[{ ...s, note: "Large bottle", revision: 2 }]} initialDraft={DRAFT} actions={d} />);
    expect([lbl("Note").value, btn("Save note").getAttribute("data-status")]).toEqual(["Large bottle", "success"]);
  });
  it.each([["the plan settings", async () => { fill("People", "4"); }],
    ["the chosen ingredients", async () => { clickTab("List"); clickBtn("Details for Beans"); tap(lbl("Use in next plan")); clickTab("Plan"); }]] as const)(
    "drops a preview when %s change while it loads, and shows the next one", async (_what, change) => {
      const first = held<ReturnType<typeof emptyPv>>(); const preview = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(emptyPv());
      rv({ actions: viewActions({ preview }) }); openPlan(); clickBtn("Preview changes");
      await change(); const field = qLbl("People"); field?.focus(); await act(async () => { first.resolve(emptyPv()); });
      expect(qBtn("Accept plan and list")).toBeNull(); if (field) expect(document.activeElement).toBe(field);
      if (!qBtn("Preview changes")) openPlan();
      clickBtn("Preview changes"); expect(await fBtn("Accept plan and list")).toBeTruthy(); expect(preview).toHaveBeenCalledTimes(2);
      expect(preview.mock.calls[1][0]).not.toEqual(preview.mock.calls[0][0]);
    });
});
