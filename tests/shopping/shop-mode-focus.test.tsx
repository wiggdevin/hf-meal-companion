// @vitest-environment jsdom
/** Shop mode is a full-screen dialog: the keyboard stays in it, Escape leaves it, and focus is never lost. */
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Aisle } from "@/lib/foods/aisle";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import { btn, cbx, clickBtn, held, mkStore, mkWindow, namedLine, ShopHarness, shopRow, tap } from "./_s3_ui";

afterEach(cleanup);
const AISLES: Record<string, Aisle> = { Apples: "produce", Pears: "produce", Milk: "dairy_eggs" };
const OFF: PriceBookState = { status: "off", quotes: [] };
const key = (k: string, shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k, shiftKey });
const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
/** A press with the keyboard: the control has the focus first. */
const press = (el: HTMLElement) => act(async () => { el.focus(); fireEvent.click(el); });
function Page(props: Partial<Parameters<typeof ShopHarness>[0]>) {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)}>Shop</button><a href="/later">Behind</a>
    {open && <ShopHarness lines={["Apples", "Pears", "Milk"].map((n) => namedLine(n))} aisles={AISLES} prices={OFF} {...props}
      onExit={() => setOpen(false)} />}</>;
}
const open = async (props: Partial<Parameters<typeof ShopHarness>[0]> = {}) => { render(<Page {...props} />); await press(btn("Shop")); };
const dialog = () => screen.queryByRole("dialog", { name: "Shop mode" });

describe("Shop mode keyboard focus", () => {
  it("keeps Tab inside, and Escape and Exit go back to the Shop button", async () => {
    await open(); expect(document.activeElement).toBe(dialog());
    key("Tab"); expect(at()).toBe("Exit"); key("Tab", true); expect(at()).toBe("Milk, to buy"); key("Tab"); expect(at()).toBe("Exit");
    (document.activeElement as HTMLElement).blur(); key("Escape"); expect([dialog(), at()]).toEqual([null, "Shop"]);
    await press(btn("Shop")); await press(btn("Exit")); expect([dialog(), at()]).toEqual([null, "Shop"]);
  });
  it("closes only the open store menu on Escape", async () => {
    await open({ stores: [mkStore("a", "Alder")] }); const menu = cbx("Store you're shopping at");
    await press(menu); expect(menu.getAttribute("aria-expanded")).toBe("true");
    key("Escape"); expect([menu.getAttribute("aria-expanded"), Boolean(dialog())]).toEqual(["false", true]);
  });
  it("moves to the folded section, or back to the item, when the control in use goes away", async () => {
    await open(); await press(shopRow("Milk")); expect(at()).toBe("Dairy and eggs · done");
    await press(btn("Dairy and eggs · done")); expect(at()).toBe("Fold Dairy and eggs");
    await press(btn("Fold Dairy and eggs")); expect(at()).toBe("Dairy and eggs · done"); cleanup();
    await open({ prices: { status: "ready", quotes: [] }, recordQuote: vi.fn(async () => ({}) as PriceBookQuote) });
    await press(shopRow("Apples")); await press(btn("Skip")); expect(at()).toBe("Apples, in cart");
    await press(shopRow("Milk")); await press(btn("Skip")); expect(at()).toBe("Dairy and eggs · done");
    // Without the keyboard in it, a section that folds takes no focus.
    (document.activeElement as HTMLElement).blur(); tap(shopRow("Pears")); await act(async () => { clickBtn("Skip"); });
    expect(document.activeElement).toBe(document.body);
  });
  it("goes on from a control that lost the focus, not from the top", async () => {
    await open(); shopRow("Apples").focus(); (document.activeElement as HTMLElement).blur();
    key("Tab"); expect(at()).toBe("Pears, to buy"); (document.activeElement as HTMLElement).blur();
    key("Tab", true); expect(at()).toBe("Apples, to buy");
  });
  it("does not disable a weekly item while its tick saves, and ignores a second press", async () => {
    const plan = namedLine("Milk", { origin: "plan", category: "core" }), save = held<void>(), patch = vi.fn(() => save.promise);
    await open({ lines: [plan, namedLine("Pears"), namedLine("Apples")], patchWindow: patch,
      windows: [mkWindow("w1", "2026-12-08", "2026-12-14", { periodId: "period-1", lineId: plan.id })] });
    await press(shopRow("Milk")); expect(at()).toBe("Dairy and eggs · done"); clickBtn("Dairy and eggs · done");
    const box = shopRow("Milk") as unknown as HTMLButtonElement; tap(box);
    expect([box.disabled, box.getAttribute("aria-disabled"), box.getAttribute("aria-busy"), patch.mock.calls.length]).toEqual([false, "true", "true", 1]);
    await act(async () => { save.resolve(); }); expect(box.getAttribute("aria-disabled")).toBeNull();
  });
});
