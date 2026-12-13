// @vitest-environment jsdom
/**
 * UI audit 2026-10-07 (Shopping r1 BLOCK): a tick made once shadowed every later read of its line,
 * so a line unticked on another device stayed "in cart" here and left the to-buy list.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingList, { type ShoppingListActions } from "./ShoppingList";
import type { ShoppingLine } from "@/lib/shopping/types";

function line(over: Partial<ShoppingLine> = {}): ShoppingLine {
  return { id: "milk", periodId: "p1", origin: "manual", name: "Milk", identity: null, category: "manual",
    needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
    purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
    revision: 1, ...over };
}

function actions(over: Partial<ShoppingListActions> = {}): ShoppingListActions {
  return { setChecked: vi.fn(async () => {}), removeLine: vi.fn(async () => {}),
    patchLine: vi.fn(async () => {}), confirmPantry: vi.fn(async () => {}), ...over };
}

const list = (lines: ShoppingLine[], a: ShoppingListActions) =>
  <ShoppingList title="This week" lines={lines} actions={a} />;
const summary = () => screen.getByText(/in cart · This week/).textContent;

afterEach(cleanup);

describe("a shopping tick", () => {
  it("gives way to a newer read of its line", async () => {
    const a = actions();
    const { rerender } = render(list([line()], a));
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Milk, to buy" })); });
    expect(summary()).toBe("1 of 1 in cart · This week");
    // This save's answer, then another device unticks it: each newer revision is the truth.
    rerender(list([line({ checked: true, revision: 2 })], a));
    expect(summary()).toBe("1 of 1 in cart · This week");
    rerender(list([line({ checked: false, revision: 3 })], a));
    expect(summary()).toBe("0 of 1 in cart · This week");
    expect(screen.getByRole("checkbox", { name: "Milk, to buy" })).toBeTruthy();
  });

  it("rolls a failed tick back to the line as last read, not over a newer tick", async () => {
    let failFirst!: (error: Error) => void;
    const setChecked = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { failFirst = reject; }))
      .mockImplementation(async () => {});
    render(list([line()], actions({ setChecked })));
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Milk, to buy" })); });
    fireEvent.click(screen.getByRole("button", { name: /In cart/ }));
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Milk, in cart" })); });
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Milk, to buy" })); });
    expect(summary()).toBe("1 of 1 in cart · This week");
    await act(async () => { failFirst(new Error("offline")); });
    // The newest tick (in cart) stands; the failed first one neither flips it nor speaks over it.
    // Taps made while the first save was out wait for it, and only the newest is then sent.
    expect(summary()).toBe("1 of 1 in cart · This week");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("offline")).toBeNull();
    expect(setChecked.mock.calls.map((call) => call[1])).toEqual([true, true]);
  });
});

describe("finding items in the add field", () => {
  it("puts a partial match in the cart once without creating a duplicate", async () => {
    const a = actions();
    const add = vi.fn();
    render(<ShoppingList title="This week" lines={[line()]} actions={a} onAddItems={add} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "mi" } });
    expect(screen.getByRole("button", { name: "Add new" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Put Milk in cart" })); });
    expect(add).not.toHaveBeenCalled();
    expect(a.setChecked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "1 of 1 items collected" })).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("keeps warnings in view by excluding marked and recalled rows from shortcuts", () => {
    const lines = [line({ ruleMark: { verdict: "blocked", reason: "Dairy" } }),
      line({ id: "oat", name: "Oat milk" })];
    render(<ShoppingList title="This week" lines={lines} actions={actions()} onAddItems={vi.fn()}
      recalls={new Map([["oat", []]])} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "milk" } });
    expect(screen.queryByRole("group", { name: "On your list" })).toBeNull();
  });
});

describe("stale pantry prompt (JD-005)", () => {
  const chickpeasId = { foodRefId: "ref-chickpeas", catalogFoodRevisionId: 1, purchaseState: "raw" as const, variantKey: "plain" };
  const prompt = "Still have Chickpeas? Pantry stock (300 g) is over 14 days old and was not subtracted.";
  const staleLine = (over: Partial<ShoppingLine> = {}) => line({
    id: "l-chickpeas", origin: "plan", name: "Chickpeas", identity: chickpeasId, category: "core",
    needGrams: 400, confirmedStockGrams: 0, purchaseConversionStatus: "known",
    pantryCheck: { staleGrams: 300, confirmedAt: "2026-11-26T12:00:00Z", prompt },
    ...over,
  });

  it("shows the pantry prompt with screen-reader context and opens the existing stock confirmation flow", async () => {
    const a = actions();
    render(list([staleLine(), line()], a));
    const notices = screen.getAllByRole("status");
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain("Pantry check for Chickpeas");
    expect(screen.getByText(prompt)).toBeTruthy();

    const checkBtn = screen.getByRole("button", { name: "Confirm or update pantry stock for Chickpeas" });
    expect(checkBtn.className).toContain("min-h-11");
    fireEvent.click(checkBtn);

    const stockInput = screen.getByLabelText("Have already (grams)") as HTMLInputElement;
    expect(stockInput.value).toBe("300");
    expect(document.activeElement).toBe(stockInput);
    fireEvent.change(stockInput, { target: { value: "250" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm stock" })); });
    expect(a.confirmPantry).toHaveBeenCalledWith(expect.objectContaining({ id: "l-chickpeas" }), 250);
  });

  it("routes to the supplied pantryCheckAction when provided, and falls back to text only without a confirm flow", () => {
    const openPantry = vi.fn();
    const { rerender } = render(<ShoppingList title="This week" lines={[staleLine()]} actions={actions()}
      pantryCheckAction={(row) => row.id === "l-chickpeas" ? openPantry : undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm or update pantry stock for Chickpeas" }));
    expect(openPantry).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Have already (grams)")).toBeNull();

    rerender(<ShoppingList title="This week" lines={[staleLine({ identity: null })]} actions={actions()} />);
    expect(screen.getByText(prompt)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm or update pantry stock for Chickpeas" })).toBeNull();
  });
});
