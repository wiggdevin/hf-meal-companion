/** After a page load the phone has no foods until a sync pass has read them. Whoever needs them can wait for that. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { foodsAreRead, syncOnce } from "@/lib/sync/client";
import { jsonRes } from "./_fixtures";
import { freshSync } from "./_harness";

const TOFU = "00000000-0000-4000-8000-000000000021", REF = "00000000-0000-4000-8000-000000000022";
const SNAP = { foods: [{ id: TOFU, name: "Tofu", per_100g: {}, deleted_at: null }], prefs: [{ food_ref_id: REF, status: "avoid", role: "protein" }], refs: [{ id: REF, user_food_id: TOFU }] };
const fx = vi.hoisted(() => ({ snapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: fx.snapshot }));

let h: AccountHandle, server: ReturnType<typeof vi.fn>;
const tofu = () => loadStore().foods[TOFU]?.status ?? null;
beforeEach(async () => {
  h = await freshSync({ store: true }); fx.snapshot.mockReset().mockResolvedValue(SNAP);
  server = vi.fn(async () => jsonRes({ changes: [], next_cursor: 0, has_more: false })); vi.stubGlobal("fetch", server);
  return () => vi.unstubAllGlobals();
});

describe("foodsAreRead", () => {
  it("starts a pass when none runs, and asks for nothing more once the foods are there", async () => {
    expect(tofu()).toBeNull(); expect([await foodsAreRead(h), tofu()]).toEqual([true, "avoid"]);
    const asked = server.mock.calls.length; expect([await foodsAreRead(h), server.mock.calls.length]).toEqual([true, asked]);
  });
  it("joins the pass that runs, and does not wait for what comes after the foods", async () => {
    let send = () => {}; const slow = new Promise<void>((r) => { send = r; });
    fx.snapshot.mockImplementation(async () => { await slow; return SNAP; });
    const pass = syncOnce(h), waiting = foodsAreRead(h); send();
    expect([await waiting, tofu(), fx.snapshot.mock.calls.length]).toEqual([true, "avoid", 1]); await pass;
  });
  it("says no when the server did not answer or the foods did not come, and tries again the next time", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    server.mockRejectedValueOnce(new TypeError("Failed to fetch")); expect(await foodsAreRead(h)).toBe(false);
    fx.snapshot.mockRejectedValueOnce(new Error("503")); expect(await foodsAreRead(h)).toBe(false);
    expect([await foodsAreRead(h), tofu()]).toEqual([true, "avoid"]);
  });
  it("stops waiting for a pass that hangs, reads nothing beside it, and takes the foods when it does end", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {}); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); onTestFinished(() => { vi.useRealTimers(); });
    let send = (_: Response) => {}; server.mockReturnValueOnce(new Promise<Response>((r) => { send = r; }));
    const begun = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => { setImmediate(r); }); };
    for (let i = 0; i < 2; i++) { const answer = foodsAreRead(h); await begun(); await vi.advanceTimersByTimeAsync(15_000); expect([await answer, tofu()]).toEqual([false, null]); }
    expect([server.mock.calls.length, fx.snapshot.mock.calls.length]).toEqual([1, 0]);
    const last = foodsAreRead(h); send(jsonRes({ changes: [], next_cursor: 0, has_more: false })); expect([await last, tofu(), fx.snapshot.mock.calls.length]).toEqual([true, "avoid", 1]);
  });
  it("answers nothing for an account that is gone, and the next one has to be read itself", async () => {
    expect(await foodsAreRead(h)).toBe(true); const next = bindAccount("22222222-2222-4222-8222-222222222222");
    await expect(foodsAreRead(h)).rejects.toBeInstanceOf(AccountChanged);
    server.mockRejectedValue(new TypeError("Failed to fetch")); expect(await foodsAreRead(next)).toBe(false);
  });
});
