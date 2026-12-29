import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  fetch: vi.fn(), mutate: vi.fn(), flush: vi.fn(), sync: vi.fn(), loadStore: vi.fn(), saveStore: vi.fn(),
  assert: vi.fn(), account: { userId: "account-a", epoch: 1 },
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => m.account, accountFetch: m.fetch,
  accountJson: async (_h: unknown, res: Response) => res.json(), assertCurrent: m.assert,
}));
vi.mock("@/lib/store", () => ({ loadStore: m.loadStore, saveStore: m.saveStore }));
vi.mock("@/lib/sync/outbox", () => ({ mutateUserSettings: m.mutate, USER_SETTINGS_KEY: "user_settings" }));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: m.flush, syncOnce: m.sync }));
import { loadDiet, saveDiet } from "@/lib/foods/diet-client";

const DIET = { flags: ["vegan"], lifestyle: { cookingEffort: "minimal" } };
const reset = () => {
  Object.values(m).forEach((v) => { if (vi.isMockFunction(v)) v.mockReset(); });
  m.mutate.mockImplementation(async (_h, edit) => edit({
    rev: 4, diet_prefs: { flags: ["vegan"], lifestyle: { cookingEffort: "balanced" } },
  }));
  m.loadStore.mockReturnValue({ settings: { dietPrefs: DIET } });
  m.fetch.mockResolvedValueOnce(Response.json({ dietPrefs: DIET, rev: 4 }))
    .mockResolvedValueOnce(Response.json({ dietPrefs: { ...DIET, flags: ["vegetarian"] }, rev: 5 }));
  m.flush.mockResolvedValue(true);
};
beforeEach(reset);

it("saveDiet folds flags into settings outbox and rejects stale, queued, or switched saves", async () => {
  const res = await saveDiet(["vegetarian"], 4);
  expect(m.mutate).toHaveBeenCalledWith(m.account, expect.any(Function));
  expect((await m.mutate.mock.results[0].value).op.payload)
    .toEqual({ diet_prefs: { flags: ["vegetarian"], lifestyle: { cookingEffort: "minimal" } } });
  expect(m.flush).toHaveBeenCalledWith(m.account); expect(m.sync).toHaveBeenCalledWith(m.account);
  expect([m.saveStore.mock.calls.length, res.rev, m.fetch.mock.calls.length]).toEqual([1, 5, 2]);
  for (const [setup, rev, msg, noMut] of [
    [() => m.flush.mockResolvedValueOnce(true).mockResolvedValueOnce(false), 4, "queued", false],
    [() => {}, 3, "changed elsewhere", true], [() => m.flush.mockResolvedValue(false), 4, "Pending profile changes", true],
    [() => m.assert.mockImplementationOnce(() => undefined).mockImplementationOnce(() => {
      throw new Error("The account changed");
    }), 4, "account changed", false],
  ] as const) {
    reset(); setup(); await expect(saveDiet(["vegetarian"], rev)).rejects.toThrow(msg);
    expect(m.saveStore).not.toHaveBeenCalled(); if (noMut) expect(m.mutate).not.toHaveBeenCalled();
  }
});

it("saving keeps an old no_nuts rule as no_peanuts, per account and in the queued change", async () => {
  for (const [userId, epoch, added] of [["account-a", 1, "vegan"], ["account-b", 2, "vegetarian"]] as const) {
    reset(); m.account = { userId, epoch };
    const old = { flags: ["no_nuts"] };
    m.mutate.mockImplementation(async (_h, edit) => edit({ rev: 4, diet_prefs: old }));
    m.fetch.mockReset().mockImplementation(async () => Response.json({ dietPrefs: old, rev: 4 }));
    m.flush.mockResolvedValueOnce(true).mockResolvedValueOnce(false); // offline after queueing: the change replays later
    const shown = (await loadDiet()).dietPrefs!.flags!;
    await expect(saveDiet([added, ...(shown as ["no_peanuts"])], 4)).rejects.toThrow("queued");
    const queued = (await m.mutate.mock.results[0].value).op.payload.diet_prefs.flags;
    expect(queued).toContain("no_peanuts");
    expect(queued).toContain(added);
    expect(m.mutate.mock.calls[0][0]).toEqual({ userId, epoch });
  }
});
