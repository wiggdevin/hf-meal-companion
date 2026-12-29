import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { adminFake } from "@/tests/helpers/admin-fake";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);
const runTurn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/coach-turn", () => ({ runTurn }));
const { POST } = await import("@/app/api/ag-ui/route");
afterEach(() => { vi.unstubAllEnvs(); adminFake.client = null; runTurn.mockReset(); });

/** The ports that a turn gets for a connection with these scopes. */
async function portsFor(scopes: string[]) {
  vi.stubEnv("COACH_ENABLED", "true");
  const user = crypto.randomUUID();
  adminFake.client = createClient("https://example.test", "fixture", { global: { fetch: async (url) => {
    const name = new URL(String(url)).pathname.split("/").at(-1);
    return Response.json(name === "lookup_api_token" ? [{ id: `t-${scopes.length}`, user_id: user, scopes }] : name === "user_settings" ? [{ time_zone: "UTC" }] : []);
  } } });
  runTurn.mockRejectedValue(new Error("stop here"));
  await (await POST(new Request("https://app.test/api/ag-ui", { method: "POST", headers: { authorization: "Bearer test" },
    body: JSON.stringify({ threadId: "t", runId: "r", messages: [{ id: "m", role: "user", content: "How did I sleep?" }] }) }))).text();
  expect(runTurn).toHaveBeenCalledOnce();
  return runTurn.mock.calls[0][4].ports as Partial<Record<"bodyDays" | "training" | "shopping" | "busyTimes", () => Promise<unknown>>>;
}

it("reads sleep, body and training data for a connection only when it holds health:read", async () => {
  const ports = await portsFor(["read", "log:write", "shopping:read"]);
  await expect(ports.bodyDays?.()).rejects.toMatchObject({ status: 403 });
  await expect(ports.training?.()).rejects.toMatchObject({ status: 403 });
  expect(ports.shopping).toBeUndefined();
});
it("reads the shopping list and the pantry for a connection only when it holds shopping:read", async () => {
  const ports = await portsFor(["read", "log:write", "health:read"]);
  await expect(ports.shopping?.()).rejects.toMatchObject({ status: 403 });
  expect(Object.keys(ports)).toEqual(["shopping", "busyTimes"]);
  runTurn.mockReset();
  const all = await portsFor(["read", "log:write", "health:read", "shopping:read"]);
  expect(Object.keys(all)).toEqual(["busyTimes"]);
  // No permission of an app covers the calendar.
  await expect(all.busyTimes?.()).rejects.toMatchObject({ status: 403 });
});
