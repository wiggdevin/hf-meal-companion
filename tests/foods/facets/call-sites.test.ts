import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonPost } from "./_helpers";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  after: vi.fn(), afterCallbacks: [] as (() => unknown)[], applyLogEntry: vi.fn(),
  ensureCatalogRevisionFacets: vi.fn(), ensureUserFoodFacets: vi.fn(),
  requireUser: vi.fn(), resolveBarcode: vi.fn(), warmEatsFacets: vi.fn(),
}));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/foods/facet-warm", () => ({
  ensureCatalogRevisionFacets: mocks.ensureCatalogRevisionFacets, ensureUserFoodFacets: mocks.ensureUserFoodFacets,
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ service: true }) }));
vi.mock("@/lib/server/eats-facet-warm", () => ({ warmEatsFacets: mocks.warmEatsFacets }));
vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: mocks.requireUser }));
vi.mock("@/lib/server/barcode", () => ({ refreshBarcode: vi.fn(), resolveBarcode: mocks.resolveBarcode }));
vi.mock("@/lib/server/log", () => ({ applyLogEntry: mocks.applyLogEntry }));
// The barcode route also reads the recall reports (tests/barcode/route.test.ts). The client here has no tables.
vi.mock("@/lib/server/recall-alerts", () => ({ readScannedReports: async () => [] }));
const barcodeRoute = await import("@/app/api/foods/barcode/route");
const logRoute = await import("@/app/api/log/commit/route");
const warmRoute = await import("@/app/api/foods/facets/warm/route");
const { HttpError } = await import("@/lib/server/auth");
const { resetRateLimits } = await import("@/lib/server/ratelimit");
const [BARCODE_URL, LOG_URL, WARM_URL] = [
  "https://app.test/api/foods/barcode", "https://app.test/api/log/commit", "https://app.test/api/foods/facets/warm"];
const resolved = (revisionId: number, description: string, brand: string | null, ingredientsText: string) => ({
  status: "resolved", gtin14: "04006381333931", cached: false, match: { revisionId, description, brand, ingredientsText,
    portions: revisionId === 81 ? [{ description: "1 bowl", isDefault: true }] : [] } });
beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  process.env.NEXT_PUBLIC_FEATURE_SCAN = "1";
  mocks.requireUser.mockResolvedValue({ userId: "user-1", client: {} });
  mocks.afterCallbacks.length = 0;
  mocks.after.mockImplementation((cb: () => unknown) => { mocks.afterCallbacks.push(cb); });
  mocks.ensureCatalogRevisionFacets.mockResolvedValue({});
  mocks.ensureUserFoodFacets.mockResolvedValue({});
  mocks.warmEatsFacets.mockResolvedValue({ foods: 0, warmed: 0, skipped: 0, errors: 0, stoppedEarly: false });
});
afterEach(() => vi.restoreAllMocks());
describe("facet creation hooks and POST /api/foods/facets/warm", () => {
  it("schedules barcode and user-food facets only after returning 200", async () => {
    mocks.resolveBarcode.mockResolvedValue(resolved(81, "Rice bowl", "Kitchen", "rice, water"));
    expect((await barcodeRoute.POST(jsonPost(BARCODE_URL, { gtin: "04006381333931" }))).status).toBe(200);
    expect(mocks.ensureCatalogRevisionFacets).not.toHaveBeenCalled();
    await mocks.afterCallbacks[0]();
    expect(mocks.ensureCatalogRevisionFacets).toHaveBeenCalledWith([81], { userId: "user-1" });
    mocks.afterCallbacks.length = 0;
    mocks.applyLogEntry.mockResolvedValue({ status: "ok", entry_id: "entry-1", rev: 1, user_food_id: "food-1" });
    expect((await logRoute.POST(jsonPost(LOG_URL, {
      label_food: { name: "Pear pouch", brand: "Serenity", ingredientsText: "pear" } }))).status).toBe(200);
    expect(mocks.ensureUserFoodFacets).not.toHaveBeenCalled();
    await mocks.afterCallbacks[0]();
    expect(mocks.ensureUserFoodFacets).toHaveBeenCalledWith(["food-1"], { userId: "user-1" });
  });
  it("swallows a rejecting dynamic import in both after() hooks", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.resetModules();
    vi.doMock("@/lib/foods/facet-warm", () => { throw new Error("import failed"); });
    const [isoBarcode, isoLog] = await Promise.all([
      import("@/app/api/foods/barcode/route"), import("@/app/api/log/commit/route")]);
    mocks.resolveBarcode.mockResolvedValue(resolved(82, "Rice", null, "rice"));
    mocks.applyLogEntry.mockResolvedValue({ status: "ok", entry_id: "entry-2", rev: 1, user_food_id: "food-2" });
    await isoBarcode.POST(jsonPost(BARCODE_URL, { gtin: "04006381333931" }));
    await isoLog.POST(jsonPost(LOG_URL, { label_food: { name: "Pear", ingredientsText: "pear" } }));
    await expect(mocks.afterCallbacks[0]()).resolves.toBeUndefined();
    await expect(mocks.afterCallbacks[1]()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
  });
  it("answers 202, warms caller Eats capped at 10, enforces 401/429, and swallows rejections", async () => {
    expect((await warmRoute.POST(jsonPost(WARM_URL))).status).toBe(202);
    expect([mocks.warmEatsFacets.mock.calls.length, mocks.afterCallbacks.length]).toEqual([0, 1]);
    await mocks.afterCallbacks[0]();
    expect(mocks.warmEatsFacets).toHaveBeenCalledWith({ service: true }, "user-1", { maxFoods: 10 });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.warmEatsFacets.mockRejectedValueOnce(new Error("down"));
    await expect(mocks.afterCallbacks[0]()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    mocks.afterCallbacks.length = 0;
    mocks.requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
    expect([(await warmRoute.POST(jsonPost(WARM_URL))).status, mocks.afterCallbacks.length]).toEqual([401, 0]);
    for (let i = 0; i < 5; i += 1) expect((await warmRoute.POST(jsonPost(WARM_URL))).status).toBe(202);
    expect([(await warmRoute.POST(jsonPost(WARM_URL))).status, mocks.afterCallbacks.length]).toEqual([429, 5]);
  });
});
