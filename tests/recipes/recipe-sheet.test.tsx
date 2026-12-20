// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type React from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, render, screen } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import RecipeItemRow from "@/components/RecipeItemRow";
import RecipeSheet, { saveCopy } from "@/components/RecipeSheet";
import type { RecipeRow } from "@/lib/recipes-client";
import { btn, qTxt, tap, txt } from "./_dom";

vi.mock("@/components/Sheet", () => ({
  default: ({ title, subtitle, children, footer }: { title: string; subtitle?: string;
    children: React.ReactNode; footer?: React.ReactNode }) =>
    <div><h2>{title}</h2><p>{subtitle}</p>{children}{footer}</div>,
}));
vi.mock("@/components/CatalogSearch", () => ({ default: () => <div data-testid="catalog-search" /> }));
const client = vi.hoisted(() => ({
  save: vi.fn(async (..._args: unknown[]) => ({ recipeId: "r1", rev: 2 })),
  remove: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock("@/lib/recipes-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipes-client")>()), saveRecipe: client.save, deleteRecipe: client.remove,
}));

// Bound once so late IndexedDB name seeds after cleanup do not trigger AccountChanged.
beforeAll(() => { unbindAccount(); bindAccount(TEST_USER); });
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory(); client.save.mockClear(); client.remove.mockClear();
  delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
});
afterEach(cleanup);

const SAVED: RecipeRow = {
  id: "r1", name: "Rice tray", servings: 4, yield_grams: null, rev: 1, nutrients_per_serving: {},
  items: [{ seq: 1, food_ref_id: "ref-rice", qty: 1, unit: "g", grams: 400, state: "cooked", food_revision_id: 11 },
    { seq: 2, food_ref_id: "ref-chicken", qty: 1, unit: "g", grams: 300, state: "cooked", food_revision_id: 22 }],
};
const picker = () => screen.queryByRole("searchbox", { name: "Search foods" });

it("renders save copy, item row, and new/editing RecipeSheet flows including save failure and delete confirmation", async () => {
  expect([saveCopy({ rev: 1 }), saveCopy(undefined)]).toEqual(["Saving keeps your earlier logs as they were.", undefined]);
  const row = renderToStaticMarkup(<RecipeItemRow name="Jasmine rice, cooked" onGrams={() => {}} onRemove={() => {}}
    item={{ seq: 1, foodRefId: "r", qty: 1, unit: "g", grams: 180, state: "cooked" }} />);
  expect([row.includes("Jasmine rice, cooked"), row.includes("180"),
    row.includes('aria-label="Remove Jasmine rice, cooked"')]).toEqual([true, true, true]);
  expect(renderToStaticMarkup(<RecipeSheet recipe={SAVED} onClose={() => {}} onSaved={() => {}} />)).toContain("2 items");

  render(<RecipeSheet onClose={() => {}} onSaved={() => {}} />);
  expect([Boolean(screen.getByRole("heading", { name: "New recipe" })), qTxt(/version/i), Boolean(picker()),
    btn("Save recipe").disabled]).toEqual([true, null, true, true]);
  cleanup();

  const [onSaved, onDeleted] = [vi.fn(), vi.fn()];
  render(<RecipeSheet recipe={SAVED} onClose={() => {}} onSaved={onSaved} onDeleted={onDeleted} />);
  expect([Boolean(screen.getByRole("heading", { name: "Edit recipe" })), picker(),
    Boolean(txt("Saving keeps your earlier logs as they were."))]).toEqual([true, null, true]);
  tap("Add ingredient"); expect([Boolean(picker()), Boolean(txt(/^2 items/))]).toEqual([true, true]);
  cleanup();

  render(<RecipeSheet recipe={SAVED} onClose={() => {}} onSaved={onSaved} onDeleted={onDeleted} />);
  await act(async () => { tap("Save recipe"); });
  expect(client.save.mock.calls[0][0]).toMatchObject({ id: "r1", baseRev: 1, name: "Rice tray" });
  expect(onSaved).toHaveBeenCalledWith({ recipeId: "r1", rev: 2 });
  client.save.mockRejectedValueOnce(new Error("QuotaExceededError"));
  await act(async () => { tap("Save recipe"); });
  expect([picker(), screen.getByRole("status").textContent]).toEqual([null, expect.stringMatching(/did not save|could not save/i)]);
  tap("Remove recipe"); expect(client.remove).not.toHaveBeenCalled();
  tap("Cancel"); expect(client.remove).not.toHaveBeenCalled();
  tap("Remove recipe"); await act(async () => { tap("Confirm remove"); });
  expect([client.remove.mock.calls[0][0], onDeleted.mock.calls.length]).toEqual([SAVED, 1]);
});
