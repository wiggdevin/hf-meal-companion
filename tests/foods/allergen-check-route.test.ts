import { beforeEach, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { postJson } from "./_route_helpers";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/allergen-evidence", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/allergen-evidence")>()), markLabelChecked: vi.fn(),
}));
const { requireUser } = await import("@/lib/server/auth");
const { markLabelChecked } = await import("@/lib/server/allergen-evidence");
const { POST } = await import("@/app/api/foods/allergen-check/route");
const R1 = "11111111-1111-4111-8111-111111111111"; const R2 = "22222222-2222-4222-8222-222222222222";
const post = (body: unknown) => POST(postJson("https://app.test/api/foods/allergen-check", body));
beforeEach(() => {
  resetRateLimits(); vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: {} as never });
  vi.mocked(markLabelChecked).mockReset().mockResolvedValue(
    { foodKeys: ["catalog_revision:410"], allergens: ["gluten"], stale: [] });
});

it("POST /api/foods/allergen-check records bound keys up to 40 and refuses missing/empty revisions or keys", async () => {
  expect((await post({ foodRefIds: [R1], checked: true, allergenKeys: ["gluten"],
    expectedRevisions: { [R1]: 410 } })).status).toBe(200);
  expect(markLabelChecked).toHaveBeenCalledWith(expect.anything(), "u1", [R1], ["gluten"], true, { [R1]: 410 });
  const keys = Array.from({ length: 40 }, (_, i) => `custom-allergen-${i}`);
  expect((await post({ foodRefIds: [R1], checked: true, allergenKeys: keys, expectedRevisions: { [R1]: 410 } })).status).toBe(200);
  expect(markLabelChecked).toHaveBeenCalledWith(expect.anything(), "u1", [R1], keys, true, { [R1]: 410 });
  vi.mocked(markLabelChecked).mockClear();
  for (const [status, body] of [
    [422, { foodRefIds: [R1], checked: true, allergenKeys: ["gluten"] }],
    [400, { foodRefIds: [R1], checked: true, expectedRevisions: { [R1]: 410 } }],
    [400, { foodRefIds: [R1], checked: true, allergenKeys: [], expectedRevisions: { [R1]: 410 } }],
    [422, { foodRefIds: [R1], checked: true, allergenKeys: ["gluten"], expectedRevisions: {} }],
    [422, { foodRefIds: [R1, R2], checked: true, allergenKeys: ["gluten"], expectedRevisions: { [R1]: 410 } }],
  ] as const) expect((await post(body)).status).toBe(status);
  expect(markLabelChecked).not.toHaveBeenCalled();
});
