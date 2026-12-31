// @vitest-environment jsdom
/** Audit week-tab-unreachable & A070: WeekPage close link and midnight rollover of "today". */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import WeekPage from "@/app/week/page";
import { localDateOf } from "@/lib/log-client";
import { loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import type { SlotOverride } from "@/lib/types";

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

  it.each([[{}, "partially done"], [{ cleared: true }, "all done"]] as const)(
    "reads the saved day for the empty meal places: %o is %s", async (saved, status) => {
      await resetTestAccount();
      const date = localDateOf(new Date()), at = new Date().toISOString();
      const rice = { name: "Rice", qty: 100, unit: "g" as const, role: "carb" as const, macros: { kcal: 130, protein: 3, carbs: 28, fat: 0 } };
      const empty: SlotOverride = { baseMealId: null, components: [], followPlan: true, ...saved };
      saveStore({ ...loadStore(), days: { [date]: { date, eaten: { "meal-1": at }, itemOverrides: {
        "meal-1": { baseMealId: null, title: "Rice bowl", components: [rice] }, "meal-2": empty, "meal-3": empty } } } });
      render(<WeekPage />);
      expect(await screen.findByRole("link", { name: new RegExp(`, ${status}$`) })).toHaveProperty("search", `?d=${date}`);
    });
});
