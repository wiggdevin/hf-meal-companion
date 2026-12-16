// @vitest-environment jsdom
/** Phase 20 1b S4 + S5: the Shopping screen's four panels and the aisle jump chips. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import ShoppingView from "@/components/ShoppingView";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

const draft = defaultShoppingDraft("2026-09-27", "America/Denver");
const period: ShoppingPeriod = { id: "p1", userId: "u1", ...draft, planRevision: 1, revision: 1 };
function line(over: Partial<ShoppingLine> = {}): ShoppingLine {
  return { id: "l1", periodId: "p1", origin: "manual", name: "Eggs", identity: null,
    category: "core", needGrams: null, confirmedStockGrams: null, buyGrams: null,
    packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false,
    note: null, revision: 1, ...over };
}
const actions = () => ({ preview: vi.fn(), patchLine: vi.fn().mockResolvedValue(undefined),
  confirmPantry: vi.fn().mockResolvedValue(undefined), addItems: vi.fn().mockResolvedValue(undefined),
  removeLine: vi.fn().mockResolvedValue(undefined), removePantry: vi.fn().mockResolvedValue(undefined),
  refresh: vi.fn().mockResolvedValue(undefined) });
afterEach(() => { cleanup(); unbindAccount(); });

const visible = (name: RegExp | string) => screen.queryByRole("heading", { name }) !== null;

describe("Shopping panels (S4)", () => {
  it("opens on List and shows one panel at a time", () => {
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={actions()} />);
    const tabs = screen.getByRole("tablist", { name: "Shopping" });
    expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["List", "Plan", "Pantry", "Stores"]);
    expect(screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "Pick from your foods" })).toBeTruthy();
    expect(screen.getByText("Store prices aren't available yet.")).toBeTruthy();
    expect(visible("Have already")).toBe(false);
    expect(screen.queryByRole("button", { name: "Preview changes" })).toBeNull();
    // The old disclosures are gone.
    expect(screen.queryByRole("button", { name: /More options/ })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(visible("Have already")).toBe(true);
    expect(screen.queryByRole("button", { name: "Pick from your foods" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(visible("This week's meals")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
    expect(screen.getByRole("button", { name: "Preview changes" })).toBeTruthy();
  });

  it("labels the panel by the selected tab", () => {
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={actions()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe(screen.getByRole("tab", { name: "Pantry" }).id);
  });

  it("keeps a typed add when the person switches panels and back", () => {
    render(<ShoppingView period={period} lines={[]} initialDraft={draft} actions={actions()} />);
    fireEvent.change(screen.getByLabelText("Add something else"), { target: { value: "Soap" } });
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect((screen.getByLabelText("Add something else") as HTMLInputElement).value).toBe("Soap");
  });

  it("returns to List once a plan is accepted", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const a = actions();
    const accept = vi.fn().mockResolvedValue(undefined);
    a.preview.mockResolvedValue({ period, lines: [line()], issues: [], unmetPins: [], accept });
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={a} />);
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept plan and list" }));
    await waitFor(() => expect(accept).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByText("Plan accepted.")).toBeTruthy();
  });

  it("lists pantry rows on the Pantry panel and removes one", async () => {
    const a = actions();
    const rice = { id: "pi1", name: "Rice", confirmedGrams: 500, revision: 1,
      identity: { foodRefId: "f2", catalogFoodRevisionId: 2, purchaseState: "raw", variantKey: "plain" } } as unknown as PantryItem;
    render(<ShoppingView period={period} lines={[]} pantry={[rice]} initialDraft={draft} actions={a} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(screen.getByText(/Rice · 500 g/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Rice from Have already" }));
    await waitFor(() => expect(a.removePantry).toHaveBeenCalled());
  });
});

describe("Aisle jump chips (S5)", () => {
  it("shows one chip per section with open lines and scrolls to it", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<ShoppingView period={period} initialDraft={draft} actions={actions()}
      lines={[line(), line({ id: "l2", name: "Dish soap" }), line({ id: "l3", name: "Paper towels" })]} />);
    const nav = screen.getByRole("navigation", { name: "Jump to a section" });
    const chips = within(nav).getAllByRole("button");
    expect(chips.length).toBeGreaterThanOrEqual(2);
    const household = chips.find((chip) => chip.textContent?.startsWith("Household"))!;
    expect(household.textContent).toMatch(/2$/);
    fireEvent.click(household);
    expect(scroll).toHaveBeenCalledOnce();
    const section = screen.getByRole("region", { name: "Household (non-food)" });
    expect(scroll.mock.contexts[0]).toBe(section);
  });

  it("shows no chips when every open line sits in one section", () => {
    render(<ShoppingView period={period} initialDraft={draft} actions={actions()}
      lines={[line({ name: "Dish soap" }), line({ id: "l2", name: "Paper towels" })]} />);
    expect(screen.queryByRole("navigation", { name: "Jump to a section" })).toBeNull();
  });
});
