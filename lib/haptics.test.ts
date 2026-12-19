import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMIT_SUCCESS_PATTERN as P, commitSuccessHaptic } from "@/lib/haptics";

afterEach(() => vi.restoreAllMocks());
describe("commitSuccessHaptic", () => {
  it("rises early then decays over a two-second envelope", () => {
    const pulses = P.filter((_, i) => i % 2 === 0);
    const pauses = P.filter((_, i) => i % 2 === 1);
    const peak = pulses.indexOf(Math.max(...pulses));
    const total = P.reduce((s, d) => s + d, 0);
    expect([P.length % 2, peak > 0 && peak <= 2, P.slice(0, peak * 2).reduce((s, d) => s + d, 0) < total / 4,
      total >= 1_900 && total <= 2_100]).toEqual([1, true, true, true]);
    for (let i = 1; i <= peak; i += 1) expect(pulses[i]).toBeGreaterThan(pulses[i - 1]);
    for (let i = peak + 1; i < pulses.length; i += 1) expect(pulses[i]).toBeLessThan(pulses[i - 1]);
    for (let i = peak + 1; i < pauses.length; i += 1) expect(pauses[i]).toBeGreaterThanOrEqual(pauses[i - 1]);
  });
  it("vibrates on supported devices and stays optional elsewhere", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });
    expect([commitSuccessHaptic(), vibrate]).toEqual([true, expect.anything()]);
    expect(vibrate).toHaveBeenCalledWith(P);
    vi.stubGlobal("navigator", {});
    expect(commitSuccessHaptic()).toBe(false);
  });
});
