import { afterEach, describe, expect, it, vi } from "vitest";
import { postJson } from "./_doc";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/server/plan-ideas", () => ({ planIdeas: vi.fn(async (_c: unknown, _a: unknown, _u: unknown,
  body: { chip: string }) => ({ cards: [], chip: body.chip, provenance: { ai: false, source: "app" }, serverMs: 42 })) }));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()),
  accountFetch: vi.fn(), accountJson: vi.fn(async (_h: unknown, res: Response) => res.json()) }));

import { POST } from "@/app/api/plan/ideas/route";
import { accountFetch, type AccountHandle } from "@/lib/device/account";
import { requestPlanIdeas, startChipRun } from "@/lib/plan/ideas-client";
import { HttpError, requireUser } from "@/lib/server/auth";
import { planIdeas } from "@/lib/server/plan-ideas";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { buffered } from "@/lib/timing";

const BODY = { chip: "protein", slot: "meal-2", date: "2026-10-08", zone: "UTC" };
const post = (value: unknown) => POST(postJson("/api/plan/ideas", value));
afterEach(() => vi.clearAllMocks());
describe("/api/plan/ideas route and chip latency marks", () => {
  it("runs IP limit before 401, limits per user, sets no-store/Server-Timing, validates and logs marks", async () => {
    vi.mocked(requireUser).mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in."));
    expect((await post(BODY)).status).toBe(401);
    expect(vi.mocked(enforceRateLimit).mock.calls[0][0]).toMatch(/^plan:ideas:pre:ip:/);
    expect(planIdeas).not.toHaveBeenCalled();
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: {} } as never);
    const res = await post(BODY);
    expect([res.status, res.headers.get("cache-control"), res.headers.get("server-timing"), (await res.json()).chip])
      .toEqual([200, "no-store", "ideas;dur=42", "protein"]);
    expect(vi.mocked(enforceRateLimit).mock.calls.map((c) => c[0])).toContain("plan:ideas:user:u1");
    expect([(await post({ ...BODY, chip: "pizza" })).status, (await post({ ...BODY, text: "Suggest three meals" })).status])
      .toEqual([400, 400]);
    vi.mocked(accountFetch).mockResolvedValueOnce(Response.json({
      cards: [], chip: "protein", provenance: { ai: false, source: "app" }, serverMs: 120 }));
    const timing = startChipRun("protein");
    timing.done((await requestPlanIdeas({} as AccountHandle, BODY as never, timing)).serverMs);
    const rows = buffered().filter((row) => row.path === "plan-chip:protein");
    expect([rows.map((r) => r.step).sort(), rows.find((r) => r.step === "server")?.ms])
      .toEqual([["card-visible", "sent", "server"], 120]);
  });
});
