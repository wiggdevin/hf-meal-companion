// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/lib/catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/catalog-client")>()), createSearchController: () => ({ search, cancel: () => {} }),
}));
import CatalogSearch from "@/components/CatalogSearch";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";

afterEach(() => { cleanup(); search.mockClear(); });

describe("a search that comes with the screen", () => {
  it("fills the field and runs it", () => {
    render(<CatalogSearch mine={{}} initialQuery="overnight oats" onPick={() => {}} />);
    expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "Search foods" }).value).toBe("overnight oats");
    expect(search).toHaveBeenCalledWith("overnight oats", expect.anything());
  });
  it("searches nothing without one", () => {
    render(<CatalogSearch mine={{}} onPick={() => {}} />);
    expect(search).not.toHaveBeenCalled();
  });
  it("searches the same words again when the food rules change, since the rows were judged before that", () => {
    render(<CatalogSearch mine={{}} onPick={() => {}} />);
    act(() => noteFoodRulesChanged());
    expect(search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "oats" } });
    act(() => noteFoodRulesChanged());
    expect(search.mock.calls.map(([words]: unknown[]) => words)).toEqual(["oats", "oats"]);
  });
});
