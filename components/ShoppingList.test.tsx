// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingList, { type ShoppingListActions } from "./ShoppingList";
import { btn, qbtn, qrole, qsa, role, typeIn } from "@/tests/helpers/coloc/components/_helpers-b";
import type { Aisle } from "@/lib/foods/aisle";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import type { ShoppingLine } from "@/lib/shopping/types";

const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "milk", periodId: "p1", origin: "manual", name: "Milk", identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
const named = (name: string, over: Partial<ShoppingLine> = {}) => line({ id: name.toLowerCase(), name, ...over });
const actions = (over: Partial<ShoppingListActions> = {}): ShoppingListActions => ({
  setChecked: vi.fn(async () => {}), removeLine: vi.fn(async () => {}),
  patchLine: vi.fn(async () => {}), confirmPantry: vi.fn(async () => {}), ...over,
});
const list = (lines: ShoppingLine[], a: ShoppingListActions) => <ShoppingList title="This week" lines={lines} actions={a} />;
/** The rows as they stand on the screen: "x" is in the cart. */
const rows = () => qsa("[data-line-id]").map((el) => `${el.dataset.lineId}${el.querySelector("[aria-checked=true]") ? " x" : ""}`);
const tick = (name: string) => act(async () => { fireEvent.click(role("checkbox", name)); });
const openCart = () => fireEvent.click(btn(/^In cart/));
const removeBy = (name: string) => { if (!qbtn(`Remove ${name}`)) fireEvent.click(btn(`Details for ${name}`)); return btn(`Remove ${name}`); };
const remove = (name: string) => { const el = removeBy(name); return act(async () => { fireEvent.click(el); }); };
afterEach(cleanup);

describe("ticks", () => {
  it("shows a tick at once, gives way to a newer read, and keeps a newer tap when an older one fails", async () => {
    const a = actions();
    const { rerender } = render(list([line()], a));
    await tick("Milk, to buy"); expect(rows()).toEqual(["milk x"]);
    rerender(list([line({ checked: true, revision: 2 })], a)); expect(rows()).toEqual(["milk x"]);
    rerender(list([line({ checked: false, revision: 3 })], a)); expect(rows()).toEqual(["milk"]);
    cleanup();
    let failFirst!: (error: Error) => void;
    const setChecked = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_r, reject) => { failFirst = reject; }))
      .mockImplementation(async () => {});
    render(list([line()], actions({ setChecked })));
    await tick("Milk, to buy"); openCart(); await tick("Milk, in cart"); await tick("Milk, to buy");
    expect([rows(), setChecked.mock.calls.length]).toEqual([["milk x"], 1]);
    await act(async () => { failFirst(new Error("offline")); });
    expect([rows(), qrole("alert"), setChecked.mock.calls.map((c) => c[1])]).toEqual([["milk x"], null, [true, true]]);
  });
  it("sends an untick only after the tick is saved, with the saved revision", async () => {
    let finish!: (saved: ShoppingLine) => void;
    const setChecked = vi.fn().mockImplementationOnce(() => new Promise<ShoppingLine>((r) => { finish = r; }));
    const a = actions({ setChecked }), saved = line({ checked: true, revision: 2 });
    const { rerender } = render(list([line()], a));
    await tick("Milk, to buy"); openCart(); await tick("Milk, in cart"); expect(setChecked).toHaveBeenCalledTimes(1);
    rerender(list([saved], a)); expect(rows()).toEqual(["milk"]);
    await act(async () => { finish(saved); });
    expect(setChecked.mock.calls.map(([l, value]) => [l.revision, value])).toEqual([[1, true], [2, false]]);
  });
  it("names each item whose tick failed, also when a newer tick on another item worked", async () => {
    const fail: Record<string, (cause: Error) => void> = {};
    const setChecked = vi.fn((l: ShoppingLine) => l.name === "Soap" ? Promise.resolve()
      : new Promise<void>((_r, reject) => { fail[l.name] = reject; }));
    render(list(["Milk", "Oats", "Soap"].map((name) => named(name)), actions({ setChecked })));
    for (const name of ["Milk", "Oats", "Soap"]) await tick(`${name}, to buy`);
    await act(async () => { fail.Milk(new TypeError("Failed to fetch")); });
    expect(role("alert").textContent).toBe("Milk did not save. Couldn't connect. Check your internet connection and try again.");
    expect(rows().sort()).toEqual(["milk", "oats x", "soap x"]);
    await act(async () => { fail.Oats(new Error("")); });
    expect([role("alert").textContent, rows().sort()]).toEqual(["Milk, Oats did not save. Try again.", ["milk", "oats", "soap x"]]);
    // A tap on another item leaves the message; a new try takes only its own name out.
    openCart(); await tick("Soap, in cart"); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
    await tick("Milk, to buy"); expect(role("alert").textContent).toBe("Oats did not save. Try again.");
    await act(async () => { fail.Milk(new Error("")); }); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
  });
  it("stops naming an item that left the list or is in the cart after all", async () => {
    const a = actions({ setChecked: vi.fn(async () => { throw new Error(""); }) }), oats = named("Oats");
    const { rerender } = render(list([line(), oats], a));
    await tick("Milk, to buy"); await tick("Oats, to buy"); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
    await remove("Milk"); expect(role("alert").textContent).toBe("Oats did not save. Try again.");
    // Another phone ticked it.
    rerender(list([line(), { ...oats, checked: true, revision: 2 }], a)); expect(qrole("alert")).toBeNull();
  });
});

describe("removing", () => {
  it("clears the bought items in one go, once a tick on its way is saved, and never a planned one", async () => {
    let saved!: () => void;
    const removeLines = vi.fn().mockResolvedValue([]), a = actions({ removeLines, setChecked: () => new Promise<void>((r) => { saved = r; }) });
    render(list([named("Beans"), named("Rice", { checked: true }), named("Oats", { origin: "plan", checked: true })], a));
    await tick("Beans, to buy"); openCart(); fireEvent.click(btn("Clear 2 bought items"));
    await act(async () => {}); expect(removeLines).not.toHaveBeenCalled();
    await act(async () => { saved(); });
    expect(removeLines.mock.calls.map(([ls]) => ls.map((l: ShoppingLine) => l.name).sort())).toEqual([["Beans", "Rice"]]);
    expect([rows(), vi.mocked(a.removeLine).mock.calls.length]).toEqual([["oats x"], 0]);
  });
  it("puts back what was not removed and says so", async () => {
    const removeLine = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    render(list([line(), named("Soap")], actions({ removeLine })));
    await remove("Soap");
    expect([role("alert").textContent, rows().sort()]).toEqual(["Soap was not removed. Try again.", ["milk", "soap"]]);
    await remove("Soap");
    expect([qrole("alert"), rows()]).toEqual([null, ["milk"]]);
  });
  it("offers no way to remove a planned item", () => {
    render(list([named("Oats", { origin: "plan" })], actions())); fireEvent.click(btn("Details for Oats"));
    expect(qbtn("Remove Oats")).toBeNull();
  });
});

describe("the keyboard's place", () => {
  const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
  const press = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
  it("goes on in the next row, and says what happened, when the row in use is ticked or removed", async () => {
    const { container } = render(list(["Milk", "Oats", "Soap"].map((name) => named(name)), actions()));
    const order = screen.getAllByRole("checkbox").map((el) => el.getAttribute("aria-label")!), said = () => container.querySelector("[aria-live=polite]")!.textContent;
    await press(role("checkbox", order[0])); expect([at(), said()]).toEqual([order[1], order[0].replace("to buy", "in cart")]);
    const last = order[2].split(",")[0]; await press(removeBy(last)); expect([at(), said()]).toEqual([order[1], `${last} removed`]);
    expect(fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true })).toBe(false);
    await press(role("checkbox", order[1])); expect(at()).toMatch(/^In cart/);
    // With the cart open, the last open item leads to the cart's own heading.
    await press(btn(/^In cart/)); await press(role("checkbox", order[0].replace("to buy", "in cart"))); expect(at()).toBe(order[1].replace("to buy", "in cart"));
    await press(role("checkbox", order[0])); expect(at()).toMatch(/^In cart/);
  });
  it("goes to the other side of the list when its own side is empty", async () => {
    render(list([line({ checked: true })], actions())); await press(btn(/^In cart/));
    await press(role("checkbox", "Milk, in cart")); expect(at()).toBe("Milk, to buy"); cleanup();
    render(list([line({ checked: true }), named("Oats")], actions())); await press(removeBy("Oats")); expect(at()).toMatch(/^In cart/); cleanup();
    render(list([line({ checked: true }), named("Oats")], actions())); await press(btn(/^In cart/));
    await press(removeBy("Milk")); expect(at()).toBe("Oats, to buy");
  });
  it("stays in the list when the last item is cleared", async () => {
    const { container } = render(<ShoppingList title="This week" lines={[line({ checked: true })]} actions={actions()} onAddItems={vi.fn()} />);
    await press(btn(/^In cart/)); await press(btn("Clear 1 bought item"));
    expect([rows(), container.contains(document.activeElement)]).toEqual([[], true]);
  });
  it("leaves the focus alone after a tap, and when it was not in the row", async () => {
    render(list(["Milk", "Oats", "Soap"].map((name) => named(name)), actions()));
    await tick("Milk, to buy"); expect(document.activeElement).toBe(document.body);
    const box = role("checkbox", "Oats, to buy"); await act(async () => { box.focus(); fireEvent.click(box, { detail: 1 }); });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the add box and the sections", () => {
  const box = () => role("textbox") as HTMLInputElement;
  it("puts a matching item in the cart, and back on the list when it was bought, without adding it twice", async () => {
    const a = actions(), add = vi.fn();
    render(<ShoppingList title="This week" lines={[line()]} actions={a} onAddItems={add} />);
    typeIn(box(), "mi"); expect(btn("Add new")).toBeTruthy();
    await act(async () => { fireEvent.click(btn("Put Milk in cart")); });
    expect([add.mock.calls.length, vi.mocked(a.setChecked).mock.calls.length, rows(), box().value]).toEqual([0, 1, ["milk x"], ""]);
    typeIn(box(), "milk"); expect(screen.queryByText("Already on your list.")).toBeNull();
    await act(async () => { fireEvent.click(btn("Put Milk back on the list")); });
    expect([vi.mocked(a.setChecked).mock.calls.map((c) => c[1]), rows(), box().value]).toEqual([[true, false], ["milk"], ""]);
  });
  it("offers no shortcut into the cart for a marked or a recalled item", () => {
    const lines = [line({ ruleMark: { verdict: "blocked", reason: "Dairy" } }), line({ id: "oat", name: "Oat milk" })];
    render(<ShoppingList title="This week" lines={lines} actions={actions()} onAddItems={vi.fn()} recalls={new Map([["oat", []]])} />);
    typeIn(box(), "milk"); expect(qrole("group", "On your list")).toBeNull();
  });
  it("groups the open items by section and moves one, and says when it did not move", async () => {
    const move = vi.fn().mockResolvedValue(undefined), lines = ["Tofu", "Eggs", "Apples", "Dish soap"].map((name) => named(name));
    const props = { title: "This week", lines: [...lines, named("Rice", { checked: true })], actions: actions(), onMoveSection: move };
    const { rerender } = render(<ShoppingList {...props} />);
    const headings = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings()).toEqual(["Produce", "Dairy and eggs", "Household (non-food)"]);
    const pick = async (section: string) => {
      fireEvent.click(role("combobox", "Section for Tofu")); await act(async () => { fireEvent.click(role("option", section)); });
    };
    fireEvent.click(btn("Details for Tofu")); await pick("Meat and seafood"); expect(move).toHaveBeenLastCalledWith(lines[0], "protein");
    const overrides = new Map<string, Aisle>([[normalizedNameKey("Tofu"), "protein"]]);
    rerender(<ShoppingList {...props} overrides={overrides} />);
    expect(headings()).toEqual(["Produce", "Meat and seafood", "Dairy and eggs", "Household (non-food)"]);
    // Back where the app would put it: the person's own choice is taken away.
    if (!qrole("combobox", "Section for Tofu")) fireEvent.click(btn("Details for Tofu"));
    move.mockRejectedValueOnce(new Error("")); await pick("Produce");
    expect([move.mock.calls.at(-1), role("alert").textContent]).toEqual([[lines[0], null], "Tofu did not move. Try again."]);
  });
  it("hands over the rows as they stand on the screen, a tick on its way included", async () => {
    const share = vi.fn();
    render(<ShoppingList title="This week" lines={[line(), named("Oats")]} actions={actions({ setChecked: () => new Promise(() => {}) })} onShare={share} />);
    await tick("Milk, to buy"); fireEvent.click(btn("Share this list"));
    expect(share.mock.calls[0][0].map((l: ShoppingLine) => [l.name, l.checked])).toEqual([["Milk", true], ["Oats", false]]);
    cleanup(); render(<ShoppingList title="This week" lines={[]} actions={actions()} onShare={share} />); expect(qbtn("Share this list")).toBeNull();
  });
});

describe("an old pantry amount", () => {
  const id = { foodRefId: "ref-chickpeas", catalogFoodRevisionId: 1, purchaseState: "raw" as const, variantKey: "plain" };
  const prompt = "Still have Chickpeas? Pantry stock (300 g) is over 14 days old and was not subtracted.";
  const stale = (over: Partial<ShoppingLine> = {}) => line({
    id: "l-chickpeas", origin: "plan", name: "Chickpeas", identity: id, category: "core", needGrams: 400,
    confirmedStockGrams: 0, purchaseConversionStatus: "known",
    pantryCheck: { staleGrams: 300, confirmedAt: "2026-11-26T12:00:00Z", prompt }, ...over,
  });
  const checkName = "Confirm or update pantry stock for Chickpeas", field = () => screen.queryByLabelText("Have already (grams)") as HTMLInputElement | null;
  it("opens the amount from the notice, or the kitchen when the food is there, and only says so without a food id", async () => {
    const a = actions();
    render(list([stale(), line()], a));
    const notice = screen.getByText(prompt).closest("[role=status]") as HTMLElement;
    expect(within(notice).getByText(/Pantry check/).textContent).toBe("Pantry check for Chickpeas");
    fireEvent.click(btn(checkName));
    await waitFor(() => expect(document.activeElement).toBe(field())); expect(field()!.value).toBe("300");
    typeIn(field()!, "250"); await act(async () => { fireEvent.click(btn("Confirm")); });
    expect(a.confirmPantry).toHaveBeenCalledWith(expect.objectContaining({ id: "l-chickpeas" }), 250);
    cleanup();
    const openPantry = vi.fn();
    const { rerender } = render(<ShoppingList title="This week" lines={[stale()]} actions={actions()}
      pantryCheckAction={(row) => row.id === "l-chickpeas" ? openPantry : undefined} />);
    fireEvent.click(btn(checkName)); expect([openPantry.mock.calls.length, field()]).toEqual([1, null]);
    rerender(list([stale({ identity: null })], actions()));
    expect([Boolean(screen.getByText(prompt)), qbtn(checkName)]).toEqual([true, null]);
  });
});

describe("what a checkbox tells a screen reader", () => {
  it("is described by the amount, the meals and the note on its row", () => {
    const sources = [{ localDate: "2026-01-05", slotId: "lunch" }] as ShoppingLine["sources"];
    render(list([named("Oats", { needGrams: 500, confirmedStockGrams: 0, buyGrams: 500, note: "rolled", sources })], actions()));
    const box = role("checkbox", "Oats, to buy"), description = document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(description).toMatch(/500.*for 1 meal · rolled/);
  });
});
