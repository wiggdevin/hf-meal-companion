// @vitest-environment jsdom
/** The add box, the food-rule marks on every place that shows a list, the Today card's count, and the labels and store groups. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import ShoppingRow from "@/components/ShoppingRow";
import PantryPanel from "@/components/shopping/PantryPanel";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import ShoppingTodayCard, { listRuleMark } from "@/components/today/ShoppingTodayCard";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { formatMoney, shoppingDate } from "@/lib/shopping/labels";
import { listAsText, MAX_QUICK_ITEMS, planQuickAdd } from "@/lib/shopping/quick-add";
import type { RuleMark } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { btn, chk, clickBtn, fill, fTxt, jsonRes, lbl, mkLine, mkPantry, mkPlanLine, txt } from "./_s3_ui";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("the add box", () => {
  const bar = (lines = [] as ReturnType<typeof mkLine>[]) => {
    const onAdd = vi.fn().mockResolvedValue(undefined); render(<QuickAddBar lines={lines} onAdd={onAdd} />);
    return { onAdd, box: lbl("Add something else") };
  };
  it("pastes a list copied from the app as its foods, without the title and headings", async () => {
    const copied = listAsText("Shopping 20 Dec – 26 Dec", [mkPlanLine({ id: "r", name: "Rice, white", buyGrams: 400, storePlaceId: "s1" }),
      mkPlanLine({ id: "m", name: "Milk", checked: true })], { stores: [{ placeId: "s1", name: "Harbor Market" }] });
    const { onAdd, box } = bar(), paste = (text: string) => fireEvent.paste(box, { clipboardData: { getData: () => text } });
    fill("Add something else", "eggs");
    expect([paste(copied), box.value]).toEqual([false, "eggs ☐ Rice, white ☐ Milk"]);
    clickBtn("Add"); await fTxt("3 items added.");
    expect(onAdd).toHaveBeenCalledWith(["eggs", "Rice, white", "Milk"]);
    // Anything else goes in as it is, also a copied list that somebody added foods to.
    expect(["oat milk, bread", "oat milk\nbread", "Recipe\n\noat milk", `${copied}\nbutter`, `${copied}\n\nbutter\noat milk`,
      "Groceries\n\nmilk\nbread\n☐ eggs", "Week\n\n☐ Milk\n\nbutter\n☐ Eggs"].map(paste)).toEqual(Array(7).fill(true));
    // What was typed after the cursor stays its own food, and a paste replaces what is selected.
    fill("Add something else", "eggs, bread"); box.setSelectionRange(4, 4);
    expect([paste("Week\n\n☐ Milk"), box.value]).toEqual([false, "eggs, bread ☐ Milk"]);
    fill("Add something else", "old text"); box.setSelectionRange(0, 8);
    expect([paste("Week\r\n\r\n☐ Milk\r\n\r\nIn cart\r\n☑ Rice"), box.value]).toEqual([false, "☐ Milk ☐ Rice"]);
  });
  it("adds 20 items at a time and keeps the rest in the box", async () => {
    const plan = planQuickAdd(["beans", ...Array.from({ length: 25 }, (_, i) => `item ${i + 1}`)].join(", "), [mkPlanLine()]);
    expect([plan.items.length, plan.rest, plan.duplicates]).toEqual([MAX_QUICK_ITEMS, "item 21, item 22, item 23, item 24, item 25", 1]);
    const { onAdd, box } = bar();
    fill("Add something else", Array.from({ length: 22 }, (_, i) => `food ${i}`).join(", ")); clickBtn("Add");
    await fTxt("20 items added; 2 more left in the box.");
    expect([onAdd.mock.calls[0][0].length, box.value]).toEqual([20, "food 20, food 21"]);
  });
  it("does not add what is on the list already", () => {
    bar([mkLine()]); fill("Add something else", "beans");
    expect([btn("Add").disabled, !!txt("Already on your list.")]).toEqual([true, true]);
  });
});

describe("food-rule marks", () => {
  const blocked: RuleMark = { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." };
  const unknown: RuleMark = { verdict: "unknown", reason: "We couldn't check Granola against your food rules." };
  const pb = (over = {}) => mkLine({ name: "Peanut butter", ruleMark: null, ...over });
  const row = (ruleMark: RuleMark | null) =>
    render(<ul><ShoppingRow line={pb({ ruleMark, note: "smooth" })} checked={false} onToggle={vi.fn()} /></ul>).container;

  it("shows the mark on the row, says the reason once to a screen reader, and shows it in the details", () => {
    const shown = row(blocked), box = chk(`Peanut butter, to buy. Off your rules: ${blocked.reason}`);
    expect([!!within(box).getByText("Off your rules"), !!within(box).getByText(/smooth/)]).toEqual([true, true]);
    expect([...shown.querySelectorAll(".sr-only")].filter((e) => !box.contains(e)).map((e) => e.textContent))
      .not.toContain(`Off your rules: ${blocked.reason}`);
    clickBtn("Details for Peanut butter"); expect(txt(blocked.reason)).toBeTruthy(); cleanup();
    row(unknown); const check = chk(`Peanut butter, to buy. Check: ${unknown.reason}`);
    expect([!!within(check).getByText("Check"), check.querySelector("[data-rule-mark='unknown']")?.getAttribute("title")])
      .toEqual([true, unknown.reason]); cleanup();
    expect([row(null).querySelector("[data-rule-mark]"), !!chk("Peanut butter, to buy")]).toEqual([null, true]);
  });
  it("shows the mark and the reason on an item in the kitchen", () => {
    render(<PantryPanel pantry={[mkPantry({ ruleMark: blocked }), mkPantry({ id: "i2", name: "Rice", ruleMark: null })]}
      removing={new Set()} error={null} onRemove={vi.fn()} />);
    const item = (name: string) => btn(`Remove ${name} from Have already`).closest("li")!;
    expect([!!within(item("Peanut butter")).getByText("Off your rules"), !!within(item("Peanut butter")).getByText(blocked.reason),
      item("Rice").querySelector("[data-rule-mark]")]).toEqual([true, true, null]);
  });
  it("puts the marks in a copied list unless they are left out", () => {
    const lines = [pb({ ruleMark: blocked }), pb({ id: "l2", name: "Granola", checked: true, ruleMark: unknown }), pb({ id: "l3", name: "Eggs" })];
    expect(listAsText("This week", lines).split("\n").filter((l) => /^[☐☑]/.test(l)))
      .toEqual([`☐ Peanut butter (Off your rules: ${blocked.reason})`, "☐ Eggs", `☑ Granola (Check: ${unknown.reason})`]);
    expect(listAsText("This week", lines, { includeRuleMarks: false })).not.toMatch(/Off your rules|Check:/);
  });
  it("sums the marks for Today, and drops a mark that it cannot read", async () => {
    expect([[null], [unknown, null], [unknown, blocked], [unknown, unknown], [blocked, blocked]]
      .map((marks) => listRuleMark(marks.map((ruleMark) => pb({ ruleMark }))))).toEqual([null, unknown,
      { verdict: "blocked", reason: "1 item off your food rules, 1 item to check." },
      { verdict: "unknown", reason: "2 items to check." }, { verdict: "blocked", reason: "2 items off your food rules." }]);
    markAccountReady(bindAccount(TEST_USER));
    const week = { id: "p1", startDate: "2026-09-30", endDate: "2026-10-06", revision: 1 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/shopping/periods/p1")
      ? jsonRes({ period: week, lines: [{ id: "a", name: "Peanut butter", checked: false, ruleMark: blocked },
        { id: "b", name: "Eggs", checked: false, ruleMark: { verdict: "nope" } }] }) : jsonRes({ periods: [week] })));
    render(<ShoppingTodayCard enabled today="2026-10-02" />); await fTxt("2 to buy");
    expect(txt("Off your rules").closest("[data-rule-mark]")?.getAttribute("title")).toBe(blocked.reason);
    expect(screen.getAllByText(blocked.reason).some((el) => !el.classList.contains("sr-only"))).toBe(true);
  });
});

it("reads dates and money the same everywhere", () => {
  expect([shoppingDate("2026-10-18"), shoppingDate("soon"), formatMoney(42.5, "USD"), formatMoney(3, null)])
    .toEqual(["18 Oct", "soon", "$42.50", "3.00"]);
});
