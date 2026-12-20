// @vitest-environment jsdom
/** Audit week-tab-unreachable & A070: WeekPage close link and midnight rollover of "today". */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import WeekPage from "@/app/week/page";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("WeekPage navigation and midnight roll", () => {
  it("renders a 44px keyboard-reachable link back to Today", () => {
    render(<WeekPage />);
    const close = screen.getByRole("link", { name: "Today" });
    expect([close.tagName, close.getAttribute("href")]).toEqual(["A", "/"]);
    expect(close.className).toContain("min-h-11");
  });

  it("moves today chip forward after local midnight", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 9, 14, 23, 59, 0));
    render(<WeekPage />);
    expect(screen.getByRole("link", { name: /^Wed 14 Oct/ }).className).toContain("chip-on");
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(screen.getByRole("link", { name: /^Thu 15 Oct/ }).className).toContain("chip-on");
    expect(screen.getByRole("link", { name: /^Wed 14 Oct/ }).className).not.toContain("chip-on");
  });
});
