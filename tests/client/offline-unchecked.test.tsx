// @vitest-environment jsdom
/** Results from the foods built into the app say that the account's food rules were not checked. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CatalogSearch from "@/components/CatalogSearch";
import LogFoodSheet from "@/components/LogFoodSheet";
import { toRows } from "@/lib/catalog-client";
import { searchFoods } from "@/lib/food-db";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/Sheet", async (orig) => ({ ...(await orig<typeof import("@/components/Sheet")>()),
  default: ({ children, footer, subtitle }: { children: React.ReactNode; footer?: React.ReactNode; subtitle?: string }) =>
    <div><p>{subtitle}</p>{children}{footer}</div> }));
vi.mock("@/components/FavoritesStrip", () => ({ default: () => null }));

beforeEach(async () => { await resetTestAccount(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const offlineSearch = () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "peanut butter" } });
};

it("marks every offline row unverified", () => {
  const rows = toRows({ kind: "offline", reason: "network", hits: searchFoods("peanut butter", {}) });
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.unverified === true)).toBe(true);
});

it("says so above offline results", async () => {
  render(<CatalogSearch mine={{}} onPick={() => {}} />);
  offlineSearch();
  expect(await screen.findByText(/Your food rules were not checked\./)).toBeTruthy();
});

it("keeps the warning on the portion view of an offline pick", async () => {
  vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH", "1");
  render(<LogFoodSheet mode="food" mine={{}} slot="meal-1" onAdd={() => {}} onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
  offlineSearch();
  fireEvent.click((await screen.findAllByRole("button", { name: /peanut butter/i }))[0]);
  expect(await screen.findByText("Not verified — check the pack")).toBeTruthy();
});
