import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { ROW, fakeClient, type Row } from "./_helpers";

vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const recompute = vi.fn();
vi.mock("@/lib/server/target-recompute", () => ({ recomputeAfterHoldChange: (...a: unknown[]) => recompute(...a) }));

const { requireUser } = await import("@/lib/server/auth");
const { GET, PUT } = await import("@/app/api/constraints/route");
const put = (b: unknown) => new Request("https://app.test/api/constraints", {
  method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(b),
});

describe("/api/constraints", () => {
  let applied: { rows: Row[] };
  beforeEach(() => {
    resetRateLimits();
    applied = { rows: [] };
    recompute.mockReset().mockResolvedValue(undefined);
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: fakeClient(ROW, applied) });
  });

  it("handles conflicts, allergen removal, unauthenticated GET, and hold-only recompute", async () => {
    const conflict = await PUT(put({ baseRev: 2, conditions: ["ulcerative colitis"] }));
    expect([conflict.status, (await conflict.json()).value])
      .toEqual([409, expect.objectContaining({ conditions: ["ulcerative colitis"] })]);
    expect((await PUT(put({ baseRev: 3, avoidAllergens: ["gluten", "apple"] }))).status).toBe(200);
    expect(applied.rows.at(-1)).toMatchObject({ avoid_allergens: ["gluten", "apple"], rev: 4 });
    expect((await PUT(put({ baseRev: 3, conditions: ["Pregnant"] }))).status).toBe(200);
    expect([recompute.mock.calls.length, recompute.mock.calls[0]?.[1]]).toEqual([1, "u1"]);
    recompute.mockClear();
    expect((await PUT(put({ baseRev: 3, avoidAllergens: ["peanut"] }))).status).toBe(200);
    expect(recompute).not.toHaveBeenCalled();
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
    expect((await GET(new Request("https://app.test/api/constraints"))).status).toBe(401);
  });
});
