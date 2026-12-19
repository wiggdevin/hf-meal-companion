import "./local-only";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, accountSnapshot, pair } from "./_admin-canary-helpers";
describe.skipIf(!HAS_BRANCH || !HAS_DB)("health route admin canary", () => {
  const c = pair({ purge: true });
  it("answers liveness only and leaves both accounts' canary rows unchanged", async () => {
    const { GET } = await import("@/app/api/health/route");
    const before = [accountSnapshot(c.a.id), accountSnapshot(c.b.id)];
    const res = await GET(new Request("https://a.test/api/health", { headers: { "x-real-ip": "203.0.113.9" } }));
    const body = await res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["db", "ok", "version"]);
    for (const id of [c.a.id, c.b.id]) expect(JSON.stringify(body)).not.toContain(id);
    expect([accountSnapshot(c.a.id), accountSnapshot(c.b.id)]).toEqual(before);
  });
});
