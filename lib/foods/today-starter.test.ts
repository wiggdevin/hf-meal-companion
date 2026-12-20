import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ accountFetch: vi.fn(), accountJson: vi.fn(), assertCurrent: vi.fn(), loadConstraints: vi.fn(),
  fetchProfileInstances: vi.fn(), loadRuleReview: vi.fn(), loadStore: vi.fn(), saveStoreFor: vi.fn(), seedZeroFoodAccount: vi.fn() }));
const account = { userId: "11111111-1111-4111-8111-111111111111", epoch: 1 };
vi.mock("@/lib/device/account", () => ({ accountHandle: () => account, currentAccountOrNull: () => account,
  accountFetch: mocks.accountFetch, accountJson: mocks.accountJson, assertCurrent: mocks.assertCurrent }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: mocks.loadConstraints }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: mocks.fetchProfileInstances }));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: mocks.loadRuleReview }));
vi.mock("@/lib/store", () => ({ loadStore: mocks.loadStore, saveStoreFor: mocks.saveStoreFor }));
vi.mock("@/lib/foods/starter-seed", () => ({ seedZeroFoodAccount: mocks.seedZeroFoodAccount }));
vi.mock("@/lib/foods/world-open-client", () => ({ markWorldOpenPending: async () => undefined,
  drainWorldOpenPending: async () => undefined }));
import { refreshStarterGate } from "./today-starter";
const [profile, instances] = [{ avoid_allergens: [], avoid_ref_ids: [] }, [{ profileId: "balanced" }]];
const savedReady = (ruleReviewReady: boolean) => expect(mocks.saveStoreFor).toHaveBeenLastCalledWith(
  account, expect.objectContaining({ settings: expect.objectContaining({ ruleReviewReady }) }), { silent: true });
beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.loadRuleReview.mockResolvedValue({ required: false }); mocks.loadConstraints.mockResolvedValue({ profile });
  mocks.fetchProfileInstances.mockResolvedValue({ instances });
  mocks.loadStore.mockReturnValue({ settings: { ruleReviewReady: false }, foods: {} });
  mocks.accountFetch.mockResolvedValue({ ok: true }); mocks.accountJson.mockResolvedValue({ enabled: true });
  mocks.seedZeroFoodAccount.mockResolvedValue(true);
});
describe("Today starter gate", () => {
  it.each([
    ["leaves recipe-enabled Eats empty while marking reviewed rules ready", async () => {
      expect([await refreshStarterGate(), mocks.seedZeroFoodAccount.mock.calls.length, mocks.loadRuleReview.mock.calls])
        .toEqual(["ready", 0, [[{ account }]]]);
      expect(mocks.accountFetch).toHaveBeenCalledWith(account, "/api/recipes/access", { cache: "no-store" }, { budget: "prefs" });
      savedReady(true); }],
    ["preserves legacy starter for an explicitly disabled account", async () => {
      mocks.accountJson.mockResolvedValue({ enabled: false, world: "closed", starterSeed: true, openDefaultPending: false });
      expect([await refreshStarterGate(), mocks.seedZeroFoodAccount.mock.calls]).toEqual(["ready", [[profile, instances]]]); }],
    ["does not seed while access decision is still loading", async () => {
      let resolve!: (r: { ok: boolean }) => void;
      mocks.accountFetch.mockReturnValue(new Promise((res) => { resolve = res; }));
      const pending = refreshStarterGate(); await Promise.resolve();
      expect(mocks.seedZeroFoodAccount).not.toHaveBeenCalled(); resolve({ ok: true });
      expect([await pending, mocks.seedZeroFoodAccount.mock.calls.length]).toEqual(["ready", 0]); }],
    ["keeps required rule review ahead of the starter", async () => {
      mocks.loadRuleReview.mockResolvedValue({ required: true }); mocks.accountFetch.mockRejectedValue(new Error("offline"));
      expect([await refreshStarterGate(), mocks.seedZeroFoodAccount.mock.calls.length]).toEqual(["review", 0]); savedReady(false); }],
  ])("%s", async (_n, fn) => { await fn(); });
  it.each([
    ["network failure", () => mocks.accountFetch.mockRejectedValue(new Error("offline"))],
    ["HTTP failure", () => mocks.accountFetch.mockResolvedValue({ ok: false })],
    ["missing decision", () => mocks.accountJson.mockResolvedValue({})],
  ])("does not seed on %s", async (_l, arrange) => {
    arrange(); expect([await refreshStarterGate(), mocks.seedZeroFoodAccount.mock.calls.length]).toEqual(["unavailable", 0]);
    savedReady(false); });
});
