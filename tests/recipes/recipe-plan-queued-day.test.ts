// @vitest-environment jsdom
/**
 * JA-012: the accept records the slot as the server holds it, so an edit to that day still queued on
 * this device is sent before the preview. Otherwise it counts as newer and hides the chosen recipe.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";

const mocked = vi.hoisted(() => ({ allOps: vi.fn(), syncOnce: vi.fn() }));
vi.mock("@/lib/sync/idb", async (original) => ({
  ...(await original<typeof import("@/lib/sync/idb")>()), allOps: mocked.allOps }));
vi.mock("@/lib/sync/client", async (original) => ({
  ...(await original<typeof import("@/lib/sync/client")>()), syncOnce: mocked.syncOnce }));

import { previewRecipePlan } from "@/lib/recipe-plan-client";

const DATE = "2026-12-13";
const dayOp = { entity: "plan_days", entity_id: DATE };
const send = vi.fn();
const preview = () => previewRecipePlan("r1", DATE, "meal-3");

beforeEach(async () => {
  await resetTestAccount();
  mocked.allOps.mockReset();
  mocked.syncOnce.mockReset().mockResolvedValue({});
  send.mockReset().mockImplementation(async () =>
    new Response(JSON.stringify({ previewId: "proof-1" }), { status: 200 }));
  vi.stubGlobal("fetch", send);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("JA-012: a recipe is placed on the day as the server holds it", () => {
  it("sends the day's queued edit before the preview", async () => {
    mocked.allOps.mockResolvedValue([dayOp]);
    mocked.syncOnce.mockImplementation(async () => {
      expect(send).not.toHaveBeenCalled();
      mocked.allOps.mockResolvedValue([]);
    });
    await preview();
    expect(mocked.syncOnce).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks for no sync when only other days or other rows are queued", async () => {
    mocked.allOps.mockResolvedValue([{ ...dayOp, entity_id: "2026-12-12" }, { entity: "water_log", entity_id: DATE }]);
    await preview();
    expect(mocked.syncOnce).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("still previews on a device that cannot read its queue", async () => {
    mocked.allOps.mockRejectedValue(new Error("IndexedDB is not available"));
    await preview();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["stays queued after two passes", async () => ({}), 2],
    ["fails to send", async () => { throw new Error("Failed to fetch"); }, 1],
  ])("previews nothing when the edit %s", async (_label, pass, passes) => {
    mocked.allOps.mockResolvedValue([dayOp]);
    mocked.syncOnce.mockImplementation(pass);
    await expect(preview()).rejects.toThrow(/last change to this day hasn’t saved yet/i);
    expect(mocked.syncOnce).toHaveBeenCalledTimes(passes);
    expect(send).not.toHaveBeenCalled();
  });
});
