// @vitest-environment jsdom
/**
 * Share preview UI (JADOS 04a / JD-011): renders the real ShoppingList and on-demand
 * SharePreviewSheet, verifying exact preview text, plain-words field summary, food-rule marks
 * left out by default with opt-in toggle, Share and Copy actions, and keyboard Escape dismissal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ShoppingList, { type ShopConfig, type ShoppingListActions } from "@/components/ShoppingList";
import type { ShoppingLine } from "@/lib/shopping/types";
import { STORE_CEDAR, STORE_HARBOR, SYNTHETIC_AS_OF, syntheticPeriod } from "../fixtures/jados-shopping/basket-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: `l-${name}`,
  periodId: "period-1",
  origin: "plan",
  name,
  identity: null,
  category: "core",
  needGrams: 500,
  confirmedStockGrams: 0,
  buyGrams: 500,
  packageGrams: null,
  purchaseConversionStatus: "known",
  sources: [],
  pinned: false,
  checked: false,
  note: null,
  revision: 1,
  ...over,
});

const actions = (): ShoppingListActions => ({
  setChecked: vi.fn(async () => {}),
  removeLine: vi.fn(async () => {}),
  patchLine: vi.fn(async () => {}),
  confirmPantry: vi.fn(async () => {}),
});

const shop = (): ShopConfig => ({
  windows: [],
  prices: { status: "ready", quotes: [] },
  period: syntheticPeriod(),
  readComplete: true,
  stores: [STORE_HARBOR, STORE_CEDAR],
  today: SYNTHETIC_AS_OF,
  recordQuote: vi.fn(),
  removeQuote: vi.fn(),
  setCurrency: vi.fn(),
});

describe("SharePreviewSheet via ShoppingList", () => {
  it("opens a preview first without sharing immediately, leaves out rule marks and notes by default, and toggles rule marks on demand", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share, clipboard: { writeText } });

    const lines = [
      line("Chickpeas", {
        buyGrams: 1000,
        packageGrams: 500,
        storePlaceId: STORE_HARBOR.placeId,
        note: "Private note: buy organic",
      }),
      line("Peanut butter", {
        buyGrams: 300,
        storePlaceId: STORE_CEDAR.placeId,
        ruleMark: { verdict: "blocked", reason: "Contains peanuts." },
      }),
      line("Olive oil", {
        buyGrams: 500,
        checked: true,
        storePlaceId: STORE_HARBOR.placeId,
      }),
      line("Dish soap", {
        origin: "manual",
        category: "manual",
        needGrams: null,
        buyGrams: null,
        purchaseConversionStatus: "unknown",
      }),
    ];

    render(<ShoppingList title="Week 1" lines={lines} actions={actions()} shop={shop()} />);

    fireEvent.click(screen.getByRole("button", { name: "Share or copy this list" }));
    const dialog = await screen.findByRole("dialog", { name: "Share list" });

    // Nothing leaves the app on the first tap.
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();

    // Plain-words summary of what is included and left out.
    expect(within(dialog).getByText(/Includes item names, quantities with units and pack counts, store groups and checked items\./)).toBeTruthy();
    expect(within(dialog).getByText(/Leaves out your account details, targets, health data, diet or allergy marks, and item notes\./)).toBeTruthy();

    // Exact preview keeps store groups, units, pack counts, checked amounts, and leaves out rule marks and notes.
    const preview = within(dialog).getByLabelText("Shared list preview");
    expect(preview.textContent).toContain("Harbor Market");
    expect(preview.textContent).toContain("☐ Chickpeas — 1000 g (2 × 500 g packs)");
    expect(preview.textContent).toContain("☑ Olive oil — 500 g");
    expect(preview.textContent).toContain("☐ Peanut butter — 300 g");
    expect(preview.textContent).toContain("No store\n☐ Dish soap");
    expect(preview.textContent).not.toContain("Off your rules");
    expect(preview.textContent).not.toContain("Contains peanuts.");
    expect(preview.textContent).not.toContain("Private note");

    // Opt-in toggle includes food-rule marks in the exact preview text.
    const toggle = within(dialog).getByRole("checkbox", { name: /Include food-rule marks/ });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    expect(preview.textContent).toContain("☐ Peanut butter — 300 g (Off your rules: Contains peanuts.)");

    // Copy sends the exact preview text (with marks now turned on) and confirms in the button.
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(preview.textContent));

    // Turn marks back off, then Share sends the mark-free text and closes the sheet.
    fireEvent.click(toggle);
    expect(preview.textContent).not.toContain("Off your rules");
    const expectedShared = preview.textContent;
    fireEvent.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: "Week 1", text: expectedShared }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share list" })).toBeNull());
  });

  it("hides the rule-mark toggle when no item carries a mark and falls back to clipboard when Web Share is absent", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share: undefined, clipboard: { writeText } });

    render(<ShoppingList title="Week 2" lines={[line("Carrots", { buyGrams: 250 })]} actions={actions()} />);
    fireEvent.click(screen.getByRole("button", { name: "Share or copy this list" }));
    const dialog = await screen.findByRole("dialog", { name: "Share list" });

    expect(within(dialog).queryByRole("checkbox", { name: /Include food-rule marks/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Week 2\n\n☐ Carrots — 250 g"));
  });

  it("reports a clipboard failure honestly and closes on Escape without sharing", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { ...navigator, share, clipboard: { writeText } });

    render(<ShoppingList title="Week 3" lines={[line("Apples", { buyGrams: 300 })]} actions={actions()} />);
    fireEvent.click(screen.getByRole("button", { name: "Share or copy this list" }));
    const dialog = await screen.findByRole("dialog", { name: "Share list" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    expect(await within(dialog).findByText("Could not copy the list.")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share list" })).toBeNull());
    expect(share).not.toHaveBeenCalled();
  });
});
