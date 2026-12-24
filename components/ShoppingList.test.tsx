// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingList, { type ShoppingListActions } from "./ShoppingList";
import { btn, qbtn, qrole, role, typeIn } from "@/tests/helpers/coloc/components/_helpers-b";
import type { ShoppingLine } from "@/lib/shopping/types";

const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "milk", periodId: "p1", origin: "manual", name: "Milk", identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
const actions = (over: Partial<ShoppingListActions> = {}): ShoppingListActions => ({
  setChecked: vi.fn(async () => {}), removeLine: vi.fn(async () => {}),
  patchLine: vi.fn(async () => {}), confirmPantry: vi.fn(async () => {}), ...over,
});
const list = (lines: ShoppingLine[], a: ShoppingListActions) => <ShoppingList title="This week" lines={lines} actions={a} />;
const summary = () => screen.getByText(/in cart · This week/).textContent;
const tick = (name: string) => act(async () => { fireEvent.click(role("checkbox", name)); });
afterEach(cleanup);

describe("ShoppingList ticks and add-field shortcuts", () => {
  it("gives way to a newer read and rolls back failures without clobbering newer queued ticks", async () => {
    const a = actions();
    const { rerender } = render(list([line()], a));
    await tick("Milk, to buy"); expect(summary()).toBe("1 of 1 in cart · This week");
    rerender(list([line({ checked: true, revision: 2 })], a)); expect(summary()).toBe("1 of 1 in cart · This week");
    rerender(list([line({ checked: false, revision: 3 })], a));
    expect([summary(), Boolean(role("checkbox", "Milk, to buy"))]).toEqual(["0 of 1 in cart · This week", true]);
    cleanup();
    let failFirst!: (error: Error) => void;
    const setChecked = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_r, reject) => { failFirst = reject; }))
      .mockImplementation(async () => {});
    render(list([line()], actions({ setChecked })));
    await tick("Milk, to buy"); fireEvent.click(btn(/In cart/));
    await tick("Milk, in cart"); await tick("Milk, to buy");
    expect(summary()).toBe("1 of 1 in cart · This week");
    await act(async () => { failFirst(new Error("offline")); });
    expect([summary(), qrole("alert"), screen.queryByText("offline"), setChecked.mock.calls.map((c) => c[1])])
      .toEqual(["1 of 1 in cart · This week", null, null, [true, true]]);
  });

  it("names each item whose tick failed, also when a newer tick on another item worked", async () => {
    const fail: Record<string, (cause: Error) => void> = {};
    const setChecked = vi.fn((l: ShoppingLine) => l.name === "Soap" ? Promise.resolve()
      : new Promise<void>((_r, reject) => { fail[l.name] = reject; }));
    render(list(["Milk", "Oats", "Soap"].map((name) => line({ id: name, name })), actions({ setChecked })));
    for (const name of ["Milk", "Oats", "Soap"]) await tick(`${name}, to buy`);
    await act(async () => { fail.Milk(new TypeError("Failed to fetch")); });
    expect(role("alert").textContent).toBe("Milk did not save. Couldn't connect. Check your internet connection and try again.");
    expect([summary(), Boolean(role("checkbox", "Milk, to buy"))]).toEqual(["2 of 3 in cart · This week", true]);
    await act(async () => { fail.Oats(new Error("")); });
    expect([role("alert").textContent, summary()]).toEqual(["Milk, Oats did not save. Try again.", "1 of 3 in cart · This week"]);
    // A tap on another item leaves the message; a new try takes only its own name out.
    fireEvent.click(btn(/In cart/)); await tick("Soap, in cart"); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
    await tick("Milk, to buy"); expect(role("alert").textContent).toBe("Oats did not save. Try again.");
    await act(async () => { fail.Milk(new Error("")); }); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
  });
  it("stops naming an item that left the list or is in the cart after all", async () => {
    const a = actions({ setChecked: vi.fn(async () => { throw new Error(""); }) }), oats = line({ id: "oats", name: "Oats" });
    const { rerender } = render(list([line(), oats], a));
    await tick("Milk, to buy"); await tick("Oats, to buy"); expect(role("alert").textContent).toBe("Milk, Oats did not save. Try again.");
    await act(async () => { fireEvent.click(btn("Remove Milk")); }); expect(role("alert").textContent).toBe("Oats did not save. Try again.");
    // Another phone ticked it.
    rerender(list([line(), { ...oats, checked: true, revision: 2 }], a)); expect(qrole("alert")).toBeNull();
  });

  it("goes on in the next row, and says what happened, when the row in use is ticked or removed", async () => {
    const names = ["Milk", "Oats", "Soap"], at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
    const press = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
    const { container } = render(<ShoppingList title="This week" actions={actions()} onOpenPick={vi.fn()}
      lines={names.map((name, i) => line({ id: `l${i}`, name }))} />);
    const order = screen.getAllByRole("checkbox").map((el) => el.getAttribute("aria-label")!), said = () => container.querySelector("[aria-live=polite]")!.textContent;
    await press(role("checkbox", order[0])); expect([at(), said()]).toEqual([order[1], order[0].replace("to buy", "in cart")]);
    const last = order[2].split(",")[0]; await press(btn(`Remove ${last}`)); expect([at(), said()]).toEqual([order[1], `${last} removed`]);
    expect(fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true })).toBe(false);
    await press(role("checkbox", order[1])); expect(at()).toMatch(/^In cart/);
    // With the cart open, the last open item leads to the cart's own heading.
    await press(btn(/In cart/)); await press(role("checkbox", order[0].replace("to buy", "in cart"))); expect(at()).toBe(order[1].replace("to buy", "in cart"));
    await press(role("checkbox", order[0])); expect(at()).toMatch(/^In cart/);
    await press(btn("Clear 2 bought items")); expect([at(), said()]).toEqual(["Pick from your foods", "2 items removed"]);
    // The only bought item goes back to the list, and so does the focus.
    cleanup(); render(list([line({ checked: true })], actions())); await press(btn(/In cart/));
    await press(role("checkbox", "Milk, in cart")); expect(at()).toBe("Milk, to buy");
    // The last row on its side leads to the other side when it is removed.
    cleanup(); render(list([line({ checked: true }), line({ id: "oats", name: "Oats" })], actions())); await press(btn("Remove Oats"));
    expect(at()).toMatch(/^In cart/);
    cleanup(); render(list([line({ checked: true }), line({ id: "oats", name: "Oats" })], actions())); await press(btn(/In cart/));
    await press(btn("Remove Milk")); expect(at()).toBe("Oats, to buy");
  });
  it("leaves the focus alone after a tap, and when it was not in the row", async () => {
    render(list([line(), line({ id: "oats", name: "Oats" }), line({ id: "soap", name: "Soap" })], actions()));
    await tick("Milk, to buy"); expect(document.activeElement).toBe(document.body);
    const box = role("checkbox", "Oats, to buy"); await act(async () => { box.focus(); fireEvent.click(box, { detail: 1 }); });
    expect(document.activeElement).toBe(document.body);
  });

  it("checks off a partial match once and hides marked/recalled rows from shortcuts", async () => {
    const a = actions(), add = vi.fn();
    render(<ShoppingList title="This week" lines={[line()]} actions={a} onAddItems={add} />);
    const input = role("textbox") as HTMLInputElement;
    typeIn(input, "mi"); expect(btn("Add new")).toBeTruthy();
    await act(async () => { fireEvent.click(btn("Put Milk in cart")); });
    expect([add.mock.calls.length, (a.setChecked as ReturnType<typeof vi.fn>).mock.calls.length,
      Boolean(role("img", "1 of 1 items collected")), input.value]).toEqual([0, 1, true, ""]);
    cleanup();
    const lines = [line({ ruleMark: { verdict: "blocked", reason: "Dairy" } }), line({ id: "oat", name: "Oat milk" })];
    render(<ShoppingList title="This week" lines={lines} actions={actions()} onAddItems={vi.fn()} recalls={new Map([["oat", []]])} />);
    typeIn(role("textbox"), "milk");
    expect(qrole("group", "On your list")).toBeNull();
  });
});

describe("stale pantry prompt (JD-005)", () => {
  const id = { foodRefId: "ref-chickpeas", catalogFoodRevisionId: 1, purchaseState: "raw" as const, variantKey: "plain" };
  const prompt = "Still have Chickpeas? Pantry stock (300 g) is over 14 days old and was not subtracted.";
  const stale = (over: Partial<ShoppingLine> = {}) => line({
    id: "l-chickpeas", origin: "plan", name: "Chickpeas", identity: id, category: "core", needGrams: 400,
    confirmedStockGrams: 0, purchaseConversionStatus: "known",
    pantryCheck: { staleGrams: 300, confirmedAt: "2026-11-26T12:00:00Z", prompt }, ...over,
  });
  const checkName = "Confirm or update pantry stock for Chickpeas";

  it("opens stock confirmation from the notice and routes custom or text-only fallbacks", async () => {
    const a = actions();
    render(list([stale(), line()], a));
    const notices = screen.getAllByRole("status");
    expect([notices.length, notices[0].textContent?.includes("Pantry check for Chickpeas"),
      Boolean(screen.getByText(prompt)), btn(checkName).className.includes("min-h-11")]).toEqual([1, true, true, true]);
    fireEvent.click(btn(checkName));
    const input = screen.getByLabelText("Have already (grams)") as HTMLInputElement;
    expect([input.value, document.activeElement]).toEqual(["300", input]);
    typeIn(input, "250");
    await act(async () => { fireEvent.click(btn("Confirm stock")); });
    expect(a.confirmPantry).toHaveBeenCalledWith(expect.objectContaining({ id: "l-chickpeas" }), 250);
    cleanup();
    const openPantry = vi.fn();
    const { rerender } = render(<ShoppingList title="This week" lines={[stale()]} actions={actions()}
      pantryCheckAction={(row) => row.id === "l-chickpeas" ? openPantry : undefined} />);
    fireEvent.click(btn(checkName));
    expect([openPantry.mock.calls.length, screen.queryByLabelText("Have already (grams)")]).toEqual([1, null]);
    rerender(list([stale({ identity: null })], actions()));
    expect([Boolean(screen.getByText(prompt)), qbtn(checkName)]).toEqual([true, null]);
  });
});
