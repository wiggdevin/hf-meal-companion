// @vitest-environment jsdom
/**
 * JA-013: the server plans a list around the edits it holds. A swap still queued on this device is
 * invisible to it, so the list would plan and buy a dish for a meal the person already changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import { resetTestAccount } from "@/tests/helpers/account";

const mocked = vi.hoisted(() => ({ allOps: vi.fn(), syncOnce: vi.fn() }));
vi.mock("@/lib/sync/idb", async (original) => ({
  ...(await original<typeof import("@/lib/sync/idb")>()), allOps: mocked.allOps }));
vi.mock("@/lib/sync/client", async (original) => ({
  ...(await original<typeof import("@/lib/sync/client")>()), syncOnce: mocked.syncOnce }));

import { previewShopping } from "@/lib/shopping-client";

const draft = { ...defaultShoppingDraft("2026-12-13", "UTC"), startDate: "2026-12-13", endDate: "2026-12-16" };
const op = (entity_id: string, entity = "plan_days") => ({ entity, entity_id });
const send = vi.fn();
const preview = () => previewShopping({ draft, basket: [] }, null);

beforeEach(async () => {
  await resetTestAccount();
  mocked.allOps.mockReset();
  mocked.syncOnce.mockReset().mockResolvedValue({});
  send.mockReset().mockImplementation(async () =>
    new Response(JSON.stringify({ previewId: "proof-1", lines: [] }), { status: 200 }));
  vi.stubGlobal("fetch", send);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("JA-013: a shopping list is planned from the days as the person left them", () => {
  it.each(["2026-12-13", "2026-12-15", "2026-12-16"])("sends a queued edit to %s before the preview", async (date) => {
    mocked.allOps.mockResolvedValue([op(date)]);
    mocked.syncOnce.mockImplementation(async () => {
      expect(send).not.toHaveBeenCalled();
      mocked.allOps.mockResolvedValue([]);
    });
    await preview();
    expect(mocked.syncOnce).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks for no sync when only days outside the list or other rows are queued", async () => {
    mocked.allOps.mockResolvedValue([op("2026-12-12"), op("2026-12-17"), op("2026-12-14", "water_log")]);
    await preview();
    expect(mocked.syncOnce).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("plans nothing while an edit in the range cannot be sent", async () => {
    mocked.allOps.mockResolvedValue([op("2026-12-14")]);
    mocked.syncOnce.mockRejectedValue(new Error("Failed to fetch"));
    await expect(preview()).rejects.toThrow(/last change to these days hasn’t saved yet/i);
    expect(send).not.toHaveBeenCalled();
  });
});
