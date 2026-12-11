// @vitest-environment jsdom
/**
 * Phase 20 1a, S2: a list row's details move the item to another section, and the account's own
 * sections regroup Pick from your foods (pickSources `overrides`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ShoppingRow from "@/components/ShoppingRow";
import { pickSources } from "@/lib/shopping/pick-sources";
import { normalizedNameKey as nameKey } from "@/lib/shopping/name-key";
import type { Food } from "@/lib/foods";
import type { ShoppingLine } from "@/lib/shopping/types";

afterEach(cleanup);

const line: ShoppingLine = { id: "l1", periodId: "p1", origin: "manual", name: "Tofu", identity: null,
  category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1 };

describe("section move", () => {
  it("offers every section in the row's details and sends the chosen one", () => {
    const onMove = vi.fn();
    render(<ul><ShoppingRow line={line} checked={false} onToggle={() => undefined}
      section={{ current: "produce", onMove }} /></ul>);
    fireEvent.click(screen.getByRole("button", { name: "Details for Tofu" }));
    const select = screen.getByRole("combobox", { name: "Section for Tofu" });
    expect(select.textContent).toContain("Produce");
    fireEvent.click(select);
    fireEvent.click(screen.getByRole("option", { name: "Meat and seafood" }));
    expect(onMove).toHaveBeenCalledWith("protein");
  });

  it("regroups Pick from your foods by the account's own section", () => {
    const tofu = { id: "tofu", name: "Tofu", role: "protein", unit: "g", perUnit: { protein: 0.1, carbs: 0, fat: 0.05 },
      status: "eats", updatedAt: "2026-10-01T00:00:00Z" } as Food;
    const args = { foods: { tofu }, starred: () => true, taste: [], lines: [],
      view: { ids: new Set(["tofu"]), marks: new Map() } };
    const before = pickSources(args).favorites[0].aisle;
    const after = pickSources({ ...args, overrides: new Map([[nameKey("Tofu"), "protein" as const]]) }).favorites[0].aisle;
    expect(before).toBe("produce");
    expect(after).toBe("protein");
  });
});
