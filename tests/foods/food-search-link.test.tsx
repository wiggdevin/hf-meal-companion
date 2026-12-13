// @vitest-environment jsdom
/**
 * Review 2026-12-13, item 10: the chat's "Search all foods" links to `/foods?search=rice`, and the
 * words were never used. The real Foods page must open its own food search on them, once per tap,
 * from the address or from a link tapped while Foods is already open.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FoodsPage from "@/app/foods/page";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { foodSearchIn, withoutFoodSearch } from "@/lib/foods/search-link";
import { TEST_USER } from "@/tests/helpers/account";

const searched = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/catalog-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/catalog-client")>(),
  createSearchController: () => ({
    search: async (query: string) => { searched.push(query); return null; },
    cancel: () => {},
  }),
}));
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => "/foods", useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const address = () => window.location.pathname + window.location.search + window.location.hash;
const field = () => screen.queryByRole<HTMLInputElement>("searchbox", { name: "Search foods" });
const sheet = () => screen.queryByRole("dialog", { name: "Add a food" });

beforeEach(() => {
  searched.length = 0;
  bindAccount(TEST_USER);
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

async function arrive(at: string) {
  window.history.replaceState(null, "", at);
  const page = render(<FoodsPage />);
  await act(async () => {});
  /** A link tapped while this page is open: only the address changes. */
  const follow = async (to: string) => {
    window.history.pushState(null, "", to);
    await act(async () => { page.rerender(<FoodsPage />); });
  };
  return { ...page, follow };
}
async function close() {
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(sheet()).toBeNull(), { timeout: 3000 });
}

describe("the /foods?search= link", () => {
  it("opens the food search on those words and looks them up", async () => {
    await arrive("/foods?search=brown%20rice");
    expect(field()?.value).toBe("brown rice");
    expect(searched).toEqual(["brown rice"]);
    expect(screen.getByText("Searching…")).toBeTruthy();
  });

  it("takes only the search out of the address, so a reload does not open it again", async () => {
    await arrive("/foods?from=chat&search=rice#eats");
    expect(field()?.value).toBe("rice");
    expect(address()).toBe("/foods?from=chat#eats");
  });

  it("opens once per tap: closing it holds, and the same link works again", async () => {
    const { follow, rerender } = await arrive("/foods?search=rice");
    await close();
    await act(async () => { rerender(<FoodsPage />); });
    expect(sheet()).toBeNull();
    await follow("/foods?search=rice");
    expect(field()?.value).toBe("rice");
  });

  it("searches a second link's words while the sheet is still open", async () => {
    const { follow } = await arrive("/foods?search=rice");
    await follow("/foods?search=oats");
    expect(field()?.value).toBe("oats");
    expect(searched).toEqual(["rice", "oats"]);
    expect(address()).toBe("/foods");
  });

  describe("a link that comes while the typed form is open", () => {
    const nameField = () => screen.queryByRole<HTMLInputElement>("textbox", { name: "Food name" });
    const open = async (then: (form: HTMLInputElement) => void = () => {}) => {
      const page = await arrive("/foods?search=rice");
      fireEvent.click(screen.getByRole("button", { name: /Something else/ }));
      then(nameField()!);
      await page.follow("/foods?search=oats");
    };

    it("takes its place when nothing was typed in it", async () => {
      await open();
      expect(nameField()).toBeNull();
      expect(field()?.value).toBe("oats");
    });

    it("leaves a typed food alone, and the new words wait in the list behind it", async () => {
      await open((form) => fireEvent.change(form, { target: { value: "Aunt's rice cake" } }));
      expect(nameField()?.value).toBe("Aunt's rice cake");
      fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
      expect(field()?.value).toBe("oats");
    });

    it("leaves typed numbers alone too", async () => {
      await open(() => fireEvent.change(screen.getByRole("textbox", { name: "Carbs g" }), { target: { value: "24" } }));
      expect(nameField()?.value).toBe("rice");
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Carbs g" }).value).toBe("24");
    });
  });

  it("brings the search back when the same link is followed again from the empty typed form", async () => {
    const { follow } = await arrive("/foods?search=rice");
    fireEvent.click(screen.getByRole("button", { name: /Something else/ }));
    await follow("/foods?search=rice");
    expect(field()?.value).toBe("rice");
  });

  it("answers from the Avoids tab too, over Favorites", async () => {
    const { follow } = await arrive("/foods#avoids");
    expect(screen.getByRole("tab", { name: "Avoids" }).getAttribute("aria-selected")).toBe("true");
    await follow("/foods?search=oats");
    expect(screen.getByRole("tab", { name: "Favorites", hidden: true }).getAttribute("aria-selected")).toBe("true");
    expect(field()?.value).toBe("oats");
  });

  it.each(["/foods", "/foods?search=", "/foods?search=%20%0A"])("opens nothing for %s", async (at) => {
    await arrive(at);
    expect(sheet()).toBeNull();
    expect(searched).toEqual([]);
  });

  it("cleans the words and cuts them to what the search takes", () => {
    expect(foodSearchIn("?search=%20rice%0A%00and%E2%80%AE%20beans%20")).toBe("rice and beans");
    expect(foodSearchIn(`?search=${"a".repeat(400)}`)).toHaveLength(120);
    expect(foodSearchIn("?q=rice")).toBeNull();
    expect(withoutFoodSearch("?search=rice")).toBe("");
    expect(withoutFoodSearch("?a=1&search=rice&b=2")).toBe("?a=1&b=2");
  });
});
