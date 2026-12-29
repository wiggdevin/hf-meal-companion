import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { adminFake } from "@/tests/helpers/admin-fake";
import { POST } from "@/app/api/ag-ui/route";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);
afterEach(() => { vi.unstubAllEnvs(); adminFake.client = null; });
function setupPatTurn(tokenId: string, user: string, scopes = ["read"]) {
  const [reads, globalReads, rpcOwners] = [[] as string[][], [] as string[], [] as string[]];
  const saves: { p_user_id: string; p_rows: { user_id: string; content: string }[] }[] = [];
  adminFake.client = createClient("https://example.test", "fixture", { global: { fetch: async (url, options) => {
    const { pathname, searchParams } = new URL(String(url));
    const name = pathname.split("/").at(-1);
    if (name === "lookup_api_token") return Response.json([{ id: tokenId, user_id: user, scopes }]);
    if (pathname.includes("/rpc/")) {
      const body = JSON.parse(String(options?.body));
      rpcOwners.push(body.p_user_id);
      if (name === "coach_save_turn") { saves.push(body); return Response.json(body.p_rows); }
      return Response.json([]);
    }
    if (name === "evidence_clock") { globalReads.push(searchParams.toString()); return Response.json([{ evidence_rev: 1 }]); }
    reads.push(searchParams.getAll("user_id"));
    if (options?.method === "HEAD") return new Response(null, { headers: { "content-range": "*/0" } });
    return Response.json(name === "user_settings" ? [{ time_zone: "UTC" }] : []);
  } } });
  return { reads, globalReads, saves, rpcOwners };
}
const sendTurn = (bearer: string, threadId: string, runId: string, id: string) => POST(new Request("https://app.test/api/ag-ui", {
  method: "POST", headers: { authorization: `Bearer ${bearer}` },
  body: JSON.stringify({ threadId, runId, messages: [{ id, role: "user", content: "diagnosis" }] }),
}));
it("runs the real governed PAT turn, including the pre-model deflection and owner-bound save", async () => {
  vi.stubEnv("COACH_ENABLED", "true");
  const user = crypto.randomUUID();
  const { reads, globalReads, saves, rpcOwners } = setupPatTurn("token", user, ["read", "log:write"]);
  const res = await sendTurn("test", "test", "r1", "first");
  expect(res.status).toBe(200);
  const events = (await res.text()).trim().split("\n\n").map((line) => JSON.parse(line.slice(6)));
  expect([events.at(-1).type, events.find((e) => e.type === "TEXT_MESSAGE_CONTENT").delta]).toEqual(["RUN_FINISHED", MEDICAL_DEFLECTION]);
  expect(saves).toMatchObject([{ p_user_id: user, p_rows: [
    { user_id: user, content: "diagnosis" }, { user_id: user, content: MEDICAL_DEFLECTION }] }]);
  expect([new Set(rpcOwners), reads.length > 5, new Set(globalReads)])
    .toEqual([new Set([user]), true, new Set(["select=evidence_rev&id=eq.1"])]);
  for (const ids of reads) expect(new Set(ids)).toEqual(new Set([`eq.${user}`]));
});
it.each([["read"], ["log:write"]])("JG-010: a connector token holding only %s is refused before a coach turn is written", async (scope) => {
  vi.stubEnv("COACH_ENABLED", "true");
  const { saves, rpcOwners } = setupPatTurn(`tok-${scope}`, crypto.randomUUID(), [scope]);
  const res = await sendTurn("one-scope-token", "jg-010-thread", "jg-010-run", "m1");
  await res.text();
  expect([res.status, saves.length, rpcOwners.length]).toEqual([403, 0, 0]);
});
