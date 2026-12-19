// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FoodsPage from "@/app/foods/page";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { foodSearchIn, withoutFoodSearch } from "@/lib/foods/search-link";
import { TEST_USER } from "@/tests/helpers/account";
import { clickBtn, draw, typeIn } from "./_ui_helpers";

const searched = vi.hoisted(() => [] as string[]);
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("@/lib/catalog-client", async (orig) => ({
  ...await orig<typeof import("@/lib/catalog-client")>(),
  createSearchController: () => ({ search: async (q: string) => { searched.push(q); return null; }, cancel: () => {} }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/foods", useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const addr = () => window.location.pathname + window.location.search + window.location.hash;
const field = () => screen.queryByRole<HTMLInputElement>("searchbox", { name: "Search foods" });
const nameField = () => screen.queryByRole<HTMLInputElement>("textbox", { name: "Food name" });
const sheet = () => screen.queryByRole("dialog", { name: "Add a food" });
const arrive = async (at: string) => {
  window.history.replaceState(null, "", at);
  const page = draw(<FoodsPage />); await act(async () => {});
  const follow = async (to: string) => { window.history.pushState(null, "", to); await act(async () => page.rerender(<FoodsPage />)); };
  return { ...page, follow };
};
beforeEach(() => {
  searched.length = 0; bindAccount(TEST_USER); Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("the /foods?search= link", () => {
  it("opens search, strips only search, opens once per tap, updates while open, and switches tab", async () => {
    const { follow, rerender } = await arrive("/foods?from=chat&search=brown%20rice#eats");
    expect([field()?.value, addr(), searched]).toEqual(["brown rice", "/foods?from=chat#eats", ["brown rice"]]);
    expect(screen.getByText("Searching…")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(sheet()).toBeNull(), { timeout: 3000 });
    await act(async () => rerender(<FoodsPage />)); expect(sheet()).toBeNull();
    await follow("/foods?search=rice"); expect(field()?.value).toBe("rice");
    await follow("/foods?search=oats");
    expect([field()?.value, addr(), searched]).toEqual(["oats", "/foods", ["brown rice", "rice", "oats"]]);
    const avoids = await arrive("/foods#avoids");
    expect(screen.getByRole("tab", { name: "Avoids" }).getAttribute("aria-selected")).toBe("true");
    await avoids.follow("/foods?search=oats");
    expect([screen.getByRole("tab", { name: "Favorites", hidden: true }).getAttribute("aria-selected"), field()?.value])
      .toEqual(["true", "oats"]);
  });
  it("replaces an empty typed form, preserves dirty inputs, ignores empty queries, and sanitizes params", async () => {
    const { follow } = await arrive("/foods?search=rice");
    clickBtn(/Something else/); await follow("/foods?search=rice");
    expect([nameField(), field()?.value]).toEqual([null, "rice"]);
    clickBtn(/Something else/); await follow("/foods?search=oats"); expect(field()?.value).toBe("oats");
    clickBtn(/Something else/); typeIn(nameField()!, "Aunt's rice cake"); await follow("/foods?search=oats");
    expect(nameField()?.value).toBe("Aunt's rice cake");
    clickBtn("Back to the list"); expect(field()?.value).toBe("oats");
    clickBtn(/Something else/); typeIn(screen.getByRole("textbox", { name: "Carbs g" }), "24"); await follow("/foods?search=barley");
    expect([nameField()?.value, screen.getByRole<HTMLInputElement>("textbox", { name: "Carbs g" }).value]).toEqual(["oats", "24"]);
    for (const empty of ["/foods", "/foods?search=", "/foods?search=%20%0A"]) {
      searched.length = 0; await arrive(empty); expect([sheet(), searched]).toEqual([null, []]);
    }
    expect([foodSearchIn("?search=%20rice%0A%00and%E2%80%AE%20beans%20"), foodSearchIn(`?search=${"a".repeat(400)}`)?.length,
      foodSearchIn("?q=rice"), withoutFoodSearch("?search=rice"), withoutFoodSearch("?a=1&search=rice&b=2")])
      .toEqual(["rice and beans", 120, null, "", "?a=1&b=2"]);
  });
});
