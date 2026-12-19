// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import WaterDial from "@/components/WaterDial";
import { HOLD_MS } from "@/lib/today/water-gesture";

describe("WaterDial", () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); cleanup(); });

  const dial = (onAddCup = () => {}, onSetCups: (cups: number) => void = () => {}) =>
    render(<WaterDial cups={2} goal={8} onAddCup={onAddCup} onSetCups={onSetCups}><span>dial</span></WaterDial>);

  it("handles idle, added on tap, and add did not land without optimistic bump", () => {
    const onAddCup = vi.fn();
    dial(onAddCup);
    const btn = screen.getByRole("button", { name: /Water: 2 of 8 cups/ });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.pointerDown(btn, { pointerId: 1, clientX: 40, button: 0 });
    fireEvent.pointerUp(btn, { pointerId: 1 });
    expect(onAddCup).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Water: 2 of 8 cups/ })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("opens the slider when held and commits the dragged count", () => {
    const onSetCups = vi.fn();
    dial(undefined, onSetCups);
    const btn = screen.getByRole("button");
    fireEvent.pointerDown(btn, { pointerId: 1, clientX: 100, button: 0 });
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    expect(screen.getByRole("status").textContent).toContain("2 cups");
    fireEvent.pointerMove(btn, { pointerId: 1, clientX: 156 });
    expect(screen.getByRole("status").textContent).toContain("4 cups");
    fireEvent.pointerUp(btn, { pointerId: 1 });
    expect(onSetCups).toHaveBeenCalledWith(4);
  });
});
