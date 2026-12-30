// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/lib/catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/catalog-client")>()), createSearchController: () => ({ search, cancel: () => {} }),
}));
import CatalogSearch from "@/components/CatalogSearch";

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
});
