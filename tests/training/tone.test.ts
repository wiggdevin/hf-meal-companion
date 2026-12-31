// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeContext, useFakeMusic } from "@/tests/fixtures/fake-music";

const NOON = Date.parse("2027-03-10T12:00:00.000Z"), later = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** A page that has just been loaded: no engine yet, and a tab of its own. */
async function page() {
  vi.resetModules(); const [{ bindAccount }, tone] = await Promise.all([import("@/lib/device/account"), import("@/lib/training/tone")]);
  return { ...tone, h: bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa") };
}
beforeEach(() => { localStorage.clear(); useFakeMusic(); vi.useFakeTimers({ now: NOON }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("makes no engine and no sound before a tap, and lets the phone's sound go again after one", async () => {
  const { h, allowTone, playTone, toneState } = await page();
  await playTone(h, NOON); expect([FakeContext.last, FakeContext.notes, toneState(h)]).toEqual([null, [], "tap"]);
  expect(allowTone(h)).toBe("on"); await later(); expect(FakeContext.last!.state).toBe("running");
  await later(1500); expect(FakeContext.last!.state).toBe("suspended");
  await playTone(h, Date.now() - 900); expect([FakeContext.notes, FakeContext.last!.state]).toEqual([[880], "running"]);
  await later(1500); expect(FakeContext.last!.state).toBe("suspended");
});
it("does not play late: not after the time, and not with the tap that lets a held back start go", async () => {
  const { h, allowTone, playTone } = await page(); allowTone(h); await later(1500); const engine = FakeContext.last;
  await playTone(h, Date.now() - 2000); expect(FakeContext.notes).toEqual([]);
  FakeContext.withheld = true; void playTone(h, Date.now()); await later(5000);
  FakeContext.withheld = false; allowTone(h); await later();
  expect([FakeContext.last === engine, engine!.state, FakeContext.notes]).toEqual([true, "running", []]);
  await playTone(h, Date.now()); expect(FakeContext.notes).toEqual([880]);
});
it("plays in one tab only, the one tapped last", async () => {
  const [one, two] = [await page(), await page()]; one.allowTone(one.h); two.allowTone(two.h); await later();
  await one.playTone(one.h, NOON); expect([one.toneState(one.h), two.toneState(two.h), FakeContext.notes]).toEqual(["tap", "on", []]);
  await two.playTone(two.h, NOON, true); expect(FakeContext.notes).toEqual([880, 1109, 1319]);
  one.allowTone(one.h); await two.playTone(two.h, NOON); expect(FakeContext.notes).toHaveLength(3);
  await one.playTone(one.h, NOON); expect(FakeContext.notes).toHaveLength(4);
});
it("does not say it is on when the phone could not keep which tab has the sound", async () => {
  const { h, allowTone, playTone } = await page(); const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
  try { expect(allowTone(h)).toBe("tap"); await playTone(h, NOON); expect(FakeContext.notes).toEqual([]); } finally { full.mockRestore(); }
});
it.each([
  ["has no sound engine", undefined],
  ["refuses to make one", class { constructor() { throw new Error("too many"); } }],
  ["refuses to start it", class extends FakeContext { resume = () => Promise.reject(new Error("not now")); }],
])("stays silent without an error when the phone %s", async (_, engine) => {
  vi.stubGlobal("AudioContext", engine); const { h, allowTone, playTone } = await page();
  expect(allowTone(h)).toBe("on"); await expect(playTone(h, NOON)).resolves.toBeUndefined();
  await later(); expect(FakeContext.notes).toEqual([]);
});
