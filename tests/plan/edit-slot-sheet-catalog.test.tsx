// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FoodComponent } from "@/lib/types";

const detail = vi.hoisted(() => ({ per100g: {} as Record<string, number | null> }));
vi.mock("@/components/Sheet", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/CatalogSearch", () => ({
  default: ({ onPick }: { onPick: (row: unknown) => void }) => (
    <button type="button" onClick={() => onPick({ catalogFoodId: 5, revisionId: 50, offPlan: [] })}>Catalog milk</button>
  ),
}));
vi.mock("@/lib/catalog-client", async (orig) => ({ ...(await orig<typeof import("@/lib/catalog-client")>()),
  catalogSearchEnabled: () => true, getFoodDetail: vi.fn(async () => ({ kind: "cached", revision: {
    description: "Milk", per_100g: detail.per100g, portions: [{ gramWeight: 244, isDefault: true }] } })) }));

import EditSlotSheet from "@/components/EditSlotSheet";
const ESPRESSO: FoodComponent = { name: "Espresso", qty: 1, unit: "oz", role: "free",
  macros: { kcal: 3, protein: 0, carbs: 1, fat: 0 } };
beforeEach(() => { detail.per100g = {}; });
afterEach(cleanup);
async function chooseMilk(per100g: Record<string, number | null>) {
  detail.per100g = per100g;
  render(<EditSlotSheet open label="Coffee" planned={[ESPRESSO]} override={undefined} target={undefined}
    foods={{}} onSave={vi.fn()} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Add something/i }));
  fireEvent.click(screen.getByRole("button", { name: "Catalog milk" }));
  await screen.findByText("How much milk did you have?");
}
it("refuses a row with an unknown macro instead of placing a zero", async () => {
  await chooseMilk({ energy_kcal: 61, protein: 3.2, carbohydrate: null, fat_total: 3.3 });
  expect([screen.queryByRole("button", { name: "That is what I had" }),
    Boolean(screen.getByText("This food is missing some nutrition numbers. Pick another."))]).toEqual([null, true]);
});
it("places a complete row", async () => {
  await chooseMilk({ energy_kcal: 61, protein: 3.2, carbohydrate: 4.8, fat_total: 3.3 });
  expect(screen.getByText("· 149 kcal")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "That is what I had" }));
  expect(screen.getByRole("button", { name: /Change Milk/ })).toBeTruthy();
});
