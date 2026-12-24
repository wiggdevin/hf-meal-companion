// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { attr, qbtn, role } from "@/tests/helpers/coloc/components/_helpers-b";

const focus = vi.hoisted(() => ({ held: null as { until: string; keys: [] } | null, write: vi.fn(), undo: vi.fn() }));
class Superseded extends Error {}
vi.mock("@/lib/shopping/focus-client", () => ({
  heldShoppingFocus: () => focus.held,
  refreshShoppingFocus: async () => {},
  writeShoppingFocus: (...a: unknown[]) => focus.write(...a),
  undoShoppingFocusWrite: (...a: unknown[]) => focus.undo(...a),
  ShoppingFocusSuperseded: Superseded,
}));

const { default: ShoppingFocusToggle, focusEndLabel } = await import("./ShoppingFocusToggle");
const UNTIL = "2099-10-24T12:00:00.000Z";
const toggle = (name = "Use my list") => fireEvent.click(role("switch", name));
const checked = () => attr(role("switch"), "aria-checked");
const mockTurnOn = () => focus.write.mockImplementation(async () => {
  focus.held = { until: UNTIL, keys: [] };
  return { actionId: "a1", until: UNTIL, previous: null };
});

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER));
  focus.held = null; focus.write.mockReset(); focus.undo.mockReset();
});
afterEach(cleanup);

describe("Shopping › Use my list", () => {
  it("turns on with end date and Undo, and turns off from an existing focus", async () => {
    mockTurnOn(); render(<ShoppingFocusToggle />); toggle();
    expect(await screen.findByText(new RegExp(`until ${focusEndLabel(UNTIL)}`))).toBeTruthy();
    expect([focus.write.mock.calls[0]?.[1], Boolean(role("button", "Undo"))]).toEqual([true, true]);
    cleanup();
    focus.held = { until: UNTIL, keys: [] };
    focus.write.mockImplementation(async () => { focus.held = null; return { actionId: "a2", until: null, previous: UNTIL }; });
    render(<ShoppingFocusToggle />); toggle();
    await waitFor(() => expect(checked()).toBe("false"));
    expect(focus.write).toHaveBeenCalledWith(expect.anything(), false);
  });

  it("is off once the end date has passed, and the first tap turns it on again", async () => {
    focus.held = { until: "2026-10-24T12:00:00.000Z", keys: [] }; mockTurnOn(); render(<ShoppingFocusToggle />);
    expect([checked(), screen.queryByText(/Meal ideas favor/)]).toEqual(["false", null]);
    toggle(); await waitFor(() => expect(checked()).toBe("true"));
    expect(focus.write).toHaveBeenCalledWith(expect.anything(), true);
  });

  it("restores held state on Undo and reports superseded Undo or write failure", async () => {
    mockTurnOn(); focus.undo.mockImplementation(async () => { focus.held = null; });
    render(<ShoppingFocusToggle />); toggle();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(checked()).toBe("false"));
    expect(focus.undo).toHaveBeenCalledWith(expect.anything(), "a1");
    cleanup();
    focus.write.mockResolvedValue({ actionId: "a1", until: UNTIL, previous: null });
    focus.undo.mockRejectedValue(new Superseded());
    render(<ShoppingFocusToggle />); toggle(); await act(async () => {});
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/newer choice is already in place/)).toBeTruthy();
    expect(qbtn("Undo")).toBeNull();
    cleanup();
    focus.undo.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementation(async () => { focus.held = null; });
    render(<ShoppingFocusToggle />); toggle();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("That did not undo. Try again.")).toBeTruthy();
    fireEvent.click(role("button", "Undo")); await waitFor(() => expect(checked()).toBe("false"));
    expect([focus.undo.mock.calls.map((c) => c[1]), qbtn("Undo")]).toEqual([["a1", "a1"], null]);
    cleanup();
    focus.write.mockRejectedValue(new Error("x"));
    render(<ShoppingFocusToggle />); toggle();
    expect(await screen.findByText("That did not save. Try again.")).toBeTruthy();
  });
});
