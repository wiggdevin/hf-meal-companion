// @vitest-environment jsdom
/**
 * Lane 1 stage 2: fluid shopping UX. The list's own quick-add box (bought items go back with one tap),
 * a batch "Clear bought items", Shop mode's trip box, tick error and self-closing price rows, the
 * price row's form, and PickList's stale-read guard and non-blocking taps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingList from "@/components/ShoppingList";
import ShopMode from "@/components/shopping/ShopMode";
import PriceRow from "@/components/shopping/PriceRow";
import PickList from "@/components/shopping/PickList";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Aisle } from "@/lib/foods/aisle";
import type { ShoppingLine } from "@/lib/shopping/types";
import { period as periodFixture } from "./fixture";

const mocks = vi.hoisted(() => ({ loadTaste: vi.fn(), listFavorites: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: () => Promise.reject(new Error("offline")) }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: mocks.loadTaste }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: mocks.listFavorites }));
vi.mock("@/components/MyFoods.favorites", () => ({
  useFoodFavorites: () => ({ isStarred: () => false, toggle: async () => {}, error: null }) }));

beforeEach(() => {
  window.localStorage.clear();
  unbindAccount();
  markAccountReady(bindAccount("11111111-1111-4111-8111-111111111111"));
  mocks.loadTaste.mockResolvedValue({ status: "unavailable" });
  mocks.listFavorites.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.loadTaste.mockReset(); mocks.listFavorites.mockReset(); });

const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: `l-${name}`, periodId: "period-1", origin: "manual", name, identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const listActions = () => ({ setChecked: vi.fn().mockResolvedValue(undefined), removeLine: vi.fn().mockResolvedValue(undefined),
  patchLine: vi.fn().mockResolvedValue(undefined), confirmPantry: vi.fn().mockResolvedValue(undefined) });

describe("ShoppingList", () => {
  it("shares a monthly plan item as bought when its current week is ticked (isDone parity)", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    const plan = line("Beans", { origin: "plan", category: "core", checked: false });
    render(<ShoppingList title="Month" lines={[plan]} actions={listActions()} showChecks={false}
      weekChecked={() => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Share or copy this list" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].text).toContain("☑ Beans");
    expect(share.mock.calls[0][0].text).not.toContain("☐ Beans");
  });

  it("puts the quick-add box above the sections, once", () => {
    render(<ShoppingList title="Week" lines={[line("Beans")]} actions={listActions()} onAddItems={vi.fn()} />);
    const box = screen.getByLabelText("Add something else");
    expect(screen.getAllByLabelText("Add something else")).toHaveLength(1);
    const section = screen.getByRole("region", { name: /Pantry|Other|Produce|Canned|Grains/ });
    expect(box.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers to put a bought item back instead of stopping at 'Already on your list'", async () => {
    const actions = listActions();
    const bought = line("Beans", { checked: true });
    render(<ShoppingList title="Week" lines={[bought]} actions={actions} onAddItems={vi.fn()} />);
    const box = screen.getByLabelText("Add something else") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "beans" } });
    expect(screen.queryByText("Already on your list.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Put Beans back on the list" }));
    await waitFor(() => expect(actions.setChecked).toHaveBeenCalledWith(bought, false));
    expect(box.value).toBe("");
  });

  it("clears bought items after an in-flight tick, with one batch call", async () => {
    const actions = { ...listActions(), removeLines: vi.fn().mockResolvedValue([]) };
    let finish!: () => void;
    actions.setChecked.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<ShoppingList title="Week" lines={[line("Beans"), line("Rice", { checked: true })]} actions={actions} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Beans, to buy/ }));
    fireEvent.click(screen.getByRole("button", { name: /In cart/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Clear 2 bought items/ }));
    await act(async () => { await Promise.resolve(); });
    expect(actions.removeLines).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    await waitFor(() => expect(actions.removeLines).toHaveBeenCalledTimes(1));
    expect(actions.removeLines.mock.calls[0][0].map((row: ShoppingLine) => row.name).sort()).toEqual(["Beans", "Rice"]);
    expect(actions.removeLine).not.toHaveBeenCalled();
  });
});

const AISLE: Record<string, Aisle> = { Apples: "produce", Spinach: "produce", Milk: "dairy_eggs" };
function Harness({ lines, tickError, onAddItems, ...rest }: {
  lines: ShoppingLine[]; tickError?: string | null; onAddItems?: (names: string[]) => Promise<void>;
  period?: ReturnType<typeof periodFixture>;
}) {
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  return <ShopMode title="Dec 1 – 7" lines={lines} today="2026-12-10" tickError={tickError}
    lineChecked={(row) => ticked[row.id] ?? row.checked}
    onToggleLine={(row) => setTicked((current) => ({ ...current, [row.id]: !(current[row.id] ?? row.checked) }))}
    windows={[]} aisleFor={(row) => AISLE[row.name] ?? "other"} prices={{ status: "ready", quotes: [] }}
    period={rest.period ?? periodFixture()} readComplete stores={[]} recordQuote={vi.fn()} onAddItems={onAddItems}
    onExit={() => undefined} />;
}
const row = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name},`) });

describe("Shop mode", () => {
  it("shows the list's tick error", () => {
    render(<Harness lines={[line("Apples")]} tickError="That tick did not save." />);
    expect(screen.getByText("That tick did not save.")).toBeTruthy();
  });

  it("closes the untouched price row of an earlier tick, and keeps one the person typed in", () => {
    render(<Harness lines={[line("Apples"), line("Spinach"), line("Milk"), line("Rice")]} />);
    fireEvent.click(row("Apples"));
    fireEvent.click(row("Spinach"));
    expect(screen.queryByRole("group", { name: "Price for Apples" })).toBeNull();
    expect(screen.getByRole("group", { name: "Price for Spinach" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "3.5" } });
    fireEvent.click(row("Milk"));
    expect(screen.getByRole("group", { name: "Price for Spinach" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Price for Milk" })).toBeTruthy();
  });

  it("adds an item to the trip from its own box", async () => {
    const onAddItems = vi.fn().mockResolvedValue(undefined);
    render(<Harness lines={[line("Apples")]} onAddItems={onAddItems} />);
    fireEvent.change(screen.getByLabelText("Add to this trip"), { target: { value: "Soap" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onAddItems).toHaveBeenCalledWith(["Soap"]));
  });

  it("offers a Fold button on a reopened all-done section", () => {
    render(<Harness lines={[line("Apples"), line("Milk")]} />);
    fireEvent.click(row("Apples"));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    fireEvent.click(screen.getByRole("button", { name: /Produce · done/ }));
    fireEvent.click(screen.getByRole("button", { name: "Fold Produce" }));
    expect(screen.getByRole("button", { name: /Produce · done/ })).toBeTruthy();
  });
});

describe("PriceRow", () => {
  it("submits on Enter (form submit) and has a submit Save button", () => {
    const onSave = vi.fn();
    render(<PriceRow name="Apples" draft={{ amount: "2", quantity: "1", basis: "each", unit: "each" }}
      status="editing" currency="USD" onChange={vi.fn()} onSave={onSave} onSkip={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).type).toBe("submit");
    expect((screen.getByRole("button", { name: "Skip" }) as HTMLButtonElement).type).toBe("button");
    fireEvent.submit(screen.getByLabelText("Price (USD)").closest("form")!);
    expect(onSave).toHaveBeenCalledOnce();
  });
});

describe("PickList", () => {
  const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
  const taste = (name: string) => ({ status: "ok", items: [{ key: name, name, days180: 5 }] });

  it("drops a stale read that answers after a newer one", async () => {
    const reads: ReturnType<typeof deferred<unknown>>[] = [];
    mocks.loadTaste.mockImplementation(() => { const read = deferred<unknown>(); reads.push(read); return read.promise; });
    render(<PickList lines={[]} onAdd={vi.fn()} onRemove={vi.fn()} />);
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(reads.length).toBeGreaterThan(1);
    await act(async () => { reads[reads.length - 1].resolve(taste("Newer food")); });
    await screen.findByText("Newer food");
    await act(async () => { reads.slice(0, -1).forEach((read) => read.resolve(taste("Older food"))); });
    expect(screen.queryByText("Older food")).toBeNull();
    expect(screen.getByText("Newer food")).toBeTruthy();
  });

  it("fires two + taps in a row without waiting for the first save", async () => {
    mocks.listFavorites.mockResolvedValue([{ kind: "food", name: "Oat milk" }, { kind: "food", name: "Tofu" }]);
    const first = deferred<void>();
    const onAdd = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    render(<PickList lines={[]} onAdd={onAdd} onRemove={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add Oat milk to list" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Tofu to list" }));
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Take Oat milk off the list" })).toBeTruthy();
    await act(async () => { first.resolve(); });
  });

  it("rolls the optimistic add back when the save fails", async () => {
    mocks.listFavorites.mockResolvedValue([{ kind: "food", name: "Oat milk" }]);
    const onAdd = vi.fn().mockRejectedValue(new Error("Did not save."));
    render(<PickList lines={[]} onAdd={onAdd} onRemove={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add Oat milk to list" }));
    expect(await screen.findByText("Did not save.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Oat milk to list" })).toBeTruthy();
  });
});
