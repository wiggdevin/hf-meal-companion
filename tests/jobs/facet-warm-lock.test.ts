import { afterEach, describe, expect, it, vi } from "vitest";
import { cronReq, expectJson, noopJobCursors } from "../server/_helpers";
const { releaseLock, warmEatsFacets } = vi.hoisted(() => ({
  releaseLock: vi.fn(async () => undefined), warmEatsFacets: vi.fn() }));
vi.mock("@/lib/server/jobs", () => ({ cronSecretOk: () => true, claimLock: async () => "taken", releaseLock,
  accountIds: async function* () { yield "u1"; } }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: () => noopJobCursors() }) }));
vi.mock("@/lib/server/eats-facet-warm", () => ({ warmEatsFacets }));
import { POST } from "@/app/api/jobs/facet-warm/route";
afterEach(() => vi.clearAllMocks());
describe("facet warm job lock", () => {
  it("releases zero-warm error runs as error and partial warms as ok", async () => {
    for (const [warmed, skipped, body, status] of [
      [0, 3, { ran: 0, errors: 1 }, "error"], [25, 2, { ran: 1, errors: 0 }, "ok"],
    ] as const) {
      warmEatsFacets.mockResolvedValue({ foods: 3, warmed, skipped, errors: 1, stoppedEarly: true });
      expect(await expectJson(await POST(cronReq("https://x/api/jobs/facet-warm", "POST")), 200)).toMatchObject(body);
      expect(releaseLock).toHaveBeenCalledWith(expect.anything(), "facet-warm", "u1", expect.any(String), status, expect.anything());
    }
  });
});
