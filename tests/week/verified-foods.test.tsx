// @vitest-environment jsdom
/** UI audit 2026-10-18 §5: WeekPage resolves each day with Today's eligible Eats and resolveStripDay. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const ids = new Set(["food-a"]);
const resolveStripDay = vi.fn();
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()), currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }) }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: vi.fn(async () => ids) }));
vi.mock("@/lib/today/resolve-strip-day", async () => {
  const { resolveDay } = await import("@/lib/resolve");
  return { resolveStripDay: (...a: Parameters<typeof resolveDay>) => { resolveStripDay(...a); return resolveDay(a[0], a[1]); } };
});
afterEach(() => { cleanup(); resolveStripDay.mockClear(); });

describe("WeekPage plan inputs", () => {
  it("resolves every day with verified Eats", async () => {
    const { default: WeekPage } = await import("@/app/week/page");
    render(<WeekPage />);
    await waitFor(() => expect(resolveStripDay).toHaveBeenCalled());
    expect(screen.queryByText("Loading your week…")).toBeNull();
    for (const call of resolveStripDay.mock.calls) expect(call[2]).toMatchObject({ eligibleFoodIds: ids, ruleReviewReady: false });
    expect(resolveStripDay.mock.calls.length % 7).toBe(0);
  });
});
