import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), draft: vi.fn(), confirm: vi.fn(), mark: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ admin: true }) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/pantry-photo", () => ({ draftPantryPhoto: mocks.draft, confirmPantryPhoto: mocks.confirm }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: mocks.mark }));
const { POST: draftRoute } = await import("@/app/api/pantry/photo/route");
const { POST: confirmRoute } = await import("@/app/api/pantry/photo/confirm/route");

const [userId, REQ_ID] = ["00000000-0000-4000-8000-000000000001", repeatUuid("1")];
const PATH = `media/${userId}/3f1b1a2c-0000-4000-8000-000000000030.jpg`;
const [draft, confirm] = [(b: unknown) => draftRoute(jsonReq("http://test/api/pantry/photo", b)),
  (b: unknown) => confirmRoute(jsonReq("http://test/api/pantry/photo/confirm", b))];
const row = (id: string, name: string, g: number | null = null) =>
  ({ id, userId, name, identity: {}, confirmedGrams: g, confirmedAt: "2026-10-07T00:00:00Z", revision: 1, source: "photo" as const });
const mockWrite = (written: ReturnType<typeof row>[], failed: unknown[] = []) => {
  mocks.confirm.mockResolvedValue({ written, failed });
  mocks.mark.mockResolvedValue(written.map((w) => ({ ...w, ruleMark: null })));
};
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ userId, client: { fake: true } }); });
describe("POST /api/pantry/photo routes", () => {
  it("draft returns server draft without writing, maps errors, and rejects bad paths (A099)", async () => {
    mocks.draft.mockResolvedValueOnce({ items: ["Eggs", "Milk"] });
    expect([await expectJson(await draft({ mediaPath: PATH }), 200), mocks.draft.mock.calls[0]])
      .toEqual([{ items: ["Eggs", "Milk"] }, [{ admin: true }, userId, PATH]]);
    mocks.draft.mockRejectedValueOnce(new HttpError(503, "provider_unavailable", "Try again later."));
    expect((await draft({ mediaPath: PATH })).status).toBe(503);
    mocks.draft.mockClear();
    for (const b of [{}, { mediaPath: "media/u/x.jpg" }, { mediaPath: `${userId}/3f1b1a2c-0000-4000-8000-000000000030.jpg` },
      { mediaPath: `media/${userId}/../aaaaaaaa-0000-4000-8000-00000000000a/x.jpg` }]) expect((await draft(b)).status).toBe(400);
    expect(mocks.draft).not.toHaveBeenCalled();
  });
  it("confirm handles null grams, partial failures, empty lists, and 48 KB body ceiling", async () => {
    mockWrite([row("p1", "Eggs")]);
    const [ok, items] = [await expectJson<{ items: unknown[]; failed: unknown[] }>(
      await confirm({ requestId: REQ_ID, items: [{ name: "Eggs", grams: null }] }), 200),
    Array.from({ length: 40 }, (_, i) => ({ name: "x".repeat(160), grams: 123.5 + i }))];
    expect([ok.items[0], ok.failed, mocks.confirm.mock.calls[0]])
      .toEqual([expect.objectContaining({ name: "Eggs", source: "photo", ruleMark: null }), [],
        [{ fake: true }, userId, [{ name: "Eggs", grams: null }], REQ_ID]]);
    const failed = [{ name: "Milk", status: 409, code: "pantry_identity_exists",
      message: "This food is already in your pantry. Reload and edit its confirmed amount." }];
    mockWrite([row("p1", "Eggs")], failed);
    const part = await expectJson<{ items: unknown[]; failed: unknown[] }>(
      await confirm({ requestId: REQ_ID, items: [{ name: "Eggs", grams: null }, { name: "Milk", grams: 500 }] }), 200);
    expect([part.items.length, part.failed]).toEqual([1, failed]);
    mocks.confirm.mockClear();
    expect([(await confirm({ requestId: REQ_ID, items: [] })).status, mocks.confirm.mock.calls.length]).toEqual([400, 0]);
    const maxBody = { requestId: REQ_ID, items };
    expect(Buffer.byteLength(JSON.stringify(maxBody), "utf8")).toBeLessThan(48 * 1024);
    mockWrite(items.map((it, i) => row(`p${i}`, it.name, it.grams)));
    expect((await expectJson<{ items: unknown[] }>(await confirm(maxBody), 200)).items).toHaveLength(40);
    mocks.confirm.mockClear();
    const big = { requestId: REQ_ID, items: Array.from({ length: 40 }, () => ({ name: "x".repeat(160), grams: 1,
      note: "y".repeat(2000) })) };
    expect([Buffer.byteLength(JSON.stringify(big), "utf8") > 48 * 1024, (await confirm(big)).status, mocks.confirm.mock.calls.length])
      .toEqual([true, 413, 0]);
  });
});
