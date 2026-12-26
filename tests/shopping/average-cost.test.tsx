// @vitest-environment jsdom
/** The average cost on the last step: an estimate that says what it is, and nothing at all when there is none. */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAverageCost } from "@/components/shopping/flow/useAverageCost";
import WeekFlow, { type WeekFlowProps } from "@/components/shopping/flow/WeekFlow";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAverage, type AverageAnswer } from "@/lib/shopping/average/client";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { shopLine } from "./_s2_plan";

const TODAY = "2026-12-14";
const ALDER: SavedStore = { placeId: "n/2", name: "Alder Market", lat: 39.74, lon: -104.98, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };
const answer = (over: Partial<AverageAnswer> = {}): AverageAnswer => ({ total: 62, priced: 14, foods: 20, unpriced: ["Salmon", "Tofu"], single: ["Butter"], state: "Colorado", month: "2026-11", produceYear: 2023, levelYear: 2025, readOn: "2026-12-25", ...over });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
async function mount(got: AverageAnswer | null | Promise<AverageAnswer | null>, over: Partial<WeekFlowProps> = {}) {
  const average = vi.fn<typeof readAverage>(async () => got);
  render(<WeekFlow account={bindAccount("u1")} country="US" today={TODAY} start="ready" periodId="list-7" draft={defaultShoppingDraft(TODAY, "UTC")}
    lines={[shopLine({ name: "Kale" }), shopLine({ name: "Eggs" })]} store={ALDER} stores={[]} average={average}
    onRecheck={async () => true} onSaved={vi.fn()} onStoreForLines={async () => []} onClose={vi.fn()} {...over} />);
  await settle();
  return average;
}
const card = () => screen.queryByRole("region", { name: "About what it costs" });
afterEach(() => { cleanup(); unbindAccount(); });

describe("the average cost", () => {
  it("says about what the list costs, for how many foods, and that it is an estimate", async () => {
    const average = await mount(answer()), said = card()?.textContent ?? "";
    expect(average.mock.calls.map(([, ask]) => ask)).toEqual([{ periodId: "list-7", at: { lat: 39.74, lon: -104.98 } }]);
    expect(said).toContain("Estimated cost in ColoradoAbout $62"); expect(said).toContain("For 14 of your 20 foods. This is an estimate from US average prices, adjusted to Colorado. Your store will differ.");
    fireEvent.click(screen.getByRole("button", { name: "How we estimate this" })); await settle();
    const all = card()?.textContent ?? "";
    for (const part of ["Not in the total: Salmon, Tofu.", "Counted as one pack, one piece or one pound, because we cannot tell how much you need: Butter.", "US average prices before tax, up to November 2026: US Bureau of Labor Statistics. Some fruit, vegetables and juice, 2023: US Department of Agriculture.",
      "Adjusted with the price level of all goods in Colorado, not only food, 2025: US Bureau of Economic Analysis.", "Read on Dec 25, 2026. BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov."]) expect(all).toContain(part);
    expect(all).not.toMatch(/Alder|cheap|near you/i); expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("names the US, and only the sources it used", async () => {
    const average = await mount(answer({ priced: 2, foods: 2, unpriced: [], single: [], state: null, levelYear: null, produceYear: null }), { store: null });
    expect(average.mock.calls.map(([, ask]) => ask)).toEqual([{ periodId: "list-7", at: null }]);
    expect(card()?.textContent).toContain("Estimated cost in the USAbout $62For all 2 foods. This is an estimate from US average prices. Your store will differ.");
    fireEvent.click(screen.getByRole("button", { name: "How we estimate this" })); await settle(); expect(card()?.textContent).not.toMatch(/Agriculture|Economic|Not in the total|one pack/); cleanup();
    // All of it from the yearly tables: then the monthly source and its month are not named.
    await mount(answer({ month: null })); fireEvent.click(screen.getByRole("button", { name: "How we estimate this" })); await settle();
    expect(card()?.textContent).toContain("US average prices before tax for fruit, vegetables and juice, 2023: US Department of Agriculture."); expect(card()?.textContent).not.toMatch(/Labor|BLS|2026: /);
  });
  it("shows nothing when there is no answer, and does not ask outside the US", async () => {
    await mount(null); expect(card()).toBeNull(); cleanup();
    const average = await mount(answer(), { country: "CA" }); expect([average.mock.calls, card()]).toEqual([[], null]);
  });
  it("gives way to a store's own prices, and stands in when the store has none", async () => {
    const start = async () => "", leave = () => {}, store = { ...ALDER, name: "King Soopers" };
    const item = { food: "Kale", upc: "0000000000011", product: "Kale", size: "1 lb", regular: 2, sale: null, quantity: 1, guess: false, check: false };
    const average = await mount(answer(), { store, kroger: true, cartPort: { read: async () => ({ status: "ok", basket: { items: [item], missing: [], notAsked: [], leftOut: [] } }), start, leave } });
    expect([average.mock.calls, card()]).toEqual([[], null]); cleanup();
    await mount(answer(), { store, kroger: true, cartPort: { read: async () => ({ status: "none" }), start, leave } }); expect(card()).not.toBeNull();
  });
});

describe("another store", () => {
  it("never shows the answer for the store before it, however late that one comes", async () => {
    const sent: ((a: AverageAnswer | null) => void)[] = [], read = vi.fn<typeof readAverage>(() => new Promise((resolve) => { sent.push(resolve); }));
    const account = bindAccount("u1"), ask = (lat: number) => ({ periodId: "list-7", at: { lat, lon: -104.98 } });
    const { result, rerender } = renderHook(({ to, list = "Kale" }: { to: ReturnType<typeof ask> | null; list?: string }) => useAverageCost(account, to, list, read), { initialProps: { to: ask(39.74) } as { to: ReturnType<typeof ask> | null; list?: string } });
    expect(result.current).toEqual({ waiting: true, answer: null });
    rerender({ to: ask(41.88) }); await act(async () => { sent[1](answer({ state: "Illinois" })); });
    expect(result.current).toEqual({ waiting: false, answer: answer({ state: "Illinois" }) });
    await act(async () => { sent[0](answer()); }); expect(result.current.answer?.state).toBe("Illinois");
    // Until the next store's answer comes nothing stands there. With nothing to ask, nothing waits.
    rerender({ to: ask(40) }); expect(result.current).toEqual({ waiting: true, answer: null });
    rerender({ to: null }); expect(result.current).toEqual({ waiting: false, answer: null }); expect(read).toHaveBeenCalledTimes(3);
    // Another amount on the list is another cost.
    rerender({ to: ask(40), list: "Kale, 2 lb" }); expect([result.current.waiting, read.mock.calls.length]).toEqual([true, 4]);
  });
});

describe("the phone's side", () => {
  const read = (body: unknown, status = 200) => readAverage(bindAccount("u1"), { periodId: "list-7", at: null }, { fetchImpl: vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch });
  it("takes a whole answer, and nothing else", async () => {
    expect(await read(answer())).toEqual(answer()); expect(await read(answer({ month: null }))).toEqual(answer({ month: null }));
    for (const bad of [{ ...answer(), total: "62" }, { ...answer(), month: "November" }, { ...answer(), month: "2026-13" }, { ...answer(), readOn: "last week" }, { ...answer(), readOn: "2026-13-40" }, { ...answer(), readOn: null }, { ...answer(), unpriced: [1] }, { ...answer(), single: undefined }, null, answer({ priced: 9 }), answer({ total: 0 })]) expect(await read(bad)).toBeNull();
    expect(await read({ error: "average_us_only" }, 404)).toBeNull();
  });
});
