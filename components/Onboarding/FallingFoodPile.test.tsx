// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STARTERS } from "@/lib/foods/starter";
import FallingFoodPile, { PILE_TIMING } from "./FallingFoodPile";
import { choicesFor, tap, tid, withFakeTimers } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(cleanup);
const deck = choicesFor(["chicken-breast-roasted", "white-rice-cooked", "olive-oil"]);
const adv = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("FallingFoodPile", () => {
  it("same-length deck swap clears prior session and ignores stale exiting disc taps", () => withFakeTimers(() => {
    const withWhey = choicesFor(["chicken-breast-roasted", "whey-protein-powder", "white-rice-cooked", "olive-oil"]);
    const noWhey = choicesFor(["chicken-breast-roasted", "tofu-firm", "white-rice-cooked", "olive-oil"]);
    const { rerender } = render(<FallingFoodPile choices={withWhey} marks={{}} onMark={vi.fn()} />);
    adv(PILE_TIMING.settleMs + 6000);
    expect(within(tid("food-pile")).getByRole("button", { name: /Whey protein/i })).toBeTruthy();
    expect(withWhey.length).toBe(noWhey.length);
    rerender(<FallingFoodPile choices={noWhey} marks={{}} onMark={vi.fn()} />); adv(PILE_TIMING.settleMs + 6000);
    expect(within(tid("food-pile")).queryByRole("button", { name: /Whey protein/i })).toBeNull();
    expect(within(tid("food-pile")).getByRole("button", { name: /Tofu/i })).toBeTruthy();
    cleanup();
    const onMark = vi.fn();
    const r2 = render(<FallingFoodPile choices={choicesFor(["chicken-breast-roasted", "whey-protein-powder"])}
      marks={{}} onMark={onMark} />);
    adv(PILE_TIMING.settleMs + 2000);
    const stale = screen.getByRole("button", { name: /Whey protein/i });
    r2.rerender(<FallingFoodPile choices={choicesFor(["chicken-breast-roasted", "tofu-firm"])} marks={{}} onMark={onMark} />);
    fireEvent.click(stale); expect(onMark).not.toHaveBeenCalledWith("whey-protein-powder", expect.anything());
  }));

  it("resolve is idempotent per disc across duplicate exit-animation echoes", () => withFakeTimers(() => {
    const onMark = vi.fn();
    render(<FallingFoodPile choices={choicesFor(["chicken-breast-roasted"])} marks={{}} onMark={onMark} />);
    adv(PILE_TIMING.settleMs);
    const disc = screen.getByRole("button", { name: /Love Chicken breast, roasted/i });
    fireEvent.click(disc); fireEvent.click(disc);
    expect(onMark).toHaveBeenCalledTimes(1); expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
  }));

  it("waits settle time, spaces spawns, and keeps fallSeconds >= 8", () => withFakeTimers(() => {
    render(<FallingFoodPile choices={deck} marks={{}} onMark={vi.fn()} />);
    adv(PILE_TIMING.settleMs - 50); expect(within(tid("food-pile")).queryAllByRole("button")).toHaveLength(0);
    adv(50); expect(within(tid("food-pile")).queryAllByRole("button")).toHaveLength(1);
    adv(PILE_TIMING.spawnBaseMs - PILE_TIMING.spawnJitterMs - 50);
    expect(within(tid("food-pile")).queryAllByRole("button")).toHaveLength(1);
    expect(PILE_TIMING.fallSeconds).toBeGreaterThanOrEqual(8);
  }));

  it("list view exposes full eligible deck, unselected and selected aria-pressed marks, and tray Remove unpicks", () => {
    render(<FallingFoodPile choices={STARTERS.slice(0, 20)} marks={{}} onMark={vi.fn()} />);
    tap("Just pick from the list"); expect(within(tid("food-grid")).getAllByRole("button")).toHaveLength(20);
    cleanup();
    const onMark = vi.fn();
    const { rerender } = render(<FallingFoodPile choices={deck} marks={{}} onMark={onMark} />);
    tap("Just pick from the list");
    const grid = tid("food-grid"); expect(within(grid).getAllByRole("button")).toHaveLength(3);
    const olive = within(grid).getByRole("button", { name: /Love Olive oil/ });
    expect(olive.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(olive); expect(onMark).toHaveBeenCalledWith("olive-oil", "eats");
    rerender(<FallingFoodPile choices={deck} marks={{ "olive-oil": "eats", "chicken-breast-roasted": "eats" }} onMark={onMark} />);
    expect(within(tid("food-grid")).getByRole("button", { name: /Love Olive oil/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(tid("food-tray")).getByRole("button", { name: /^Remove Chicken breast, roasted/i }));
    expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "neutral");
  });
});
