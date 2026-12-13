import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { adminFake } from "@/tests/helpers/admin-fake";
import { POST } from "@/app/api/ag-ui/route";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);
afterEach(() => { vi.unstubAllEnvs(); adminFake.client = null; });

it("runs the real governed PAT turn, including the pre-model deflection and owner-bound save", async () => {
  vi.stubEnv("COACH_ENABLED", "true");
  const user = crypto.randomUUID();
  const reads: string[][] = [];
  const globalReads: string[] = [];
  const saves: { p_user_id: string; p_rows: { user_id: string; content: string }[] }[] = [];
  const rpcOwners: string[] = [];
  adminFake.client = createClient("https://example.test", "fixture", { global: {
    fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(String(url));
      const name = pathname.split("/").at(-1);
      if (name === "lookup_api_token") return Response.json([{ id: "token", user_id: user, scopes: ["read"] }]);
      if (pathname.includes("/rpc/")) {
        const body = JSON.parse(String(options?.body));
        rpcOwners.push(body.p_user_id);
        if (name === "coach_save_turn") { saves.push(body); return Response.json(body.p_rows); }
        return Response.json([]);
      }
      // The food-evidence counter is one row for everybody and has no owner column (JG-002).
      if (name === "evidence_clock") { globalReads.push(searchParams.toString()); return Response.json([{ evidence_rev: 1 }]); }
      reads.push(searchParams.getAll("user_id"));
      if (options?.method === "HEAD") return new Response(null, { headers: { "content-range": "*/0" } });
      return Response.json(name === "user_settings" ? [{ time_zone: "UTC" }] : []);
    },
  } });
  const response = await POST(new Request("https://app.test/api/ag-ui", {
    method: "POST", headers: { authorization: "Bearer test" },
    body: JSON.stringify({ threadId: "test", runId: "r1", messages: [
      { id: "first", role: "user", content: "diagnosis" },
    ] }),
  }));
  expect(response.status).toBe(200);
  const events = (await response.text()).trim().split("\n\n").map(line => JSON.parse(line.slice(6)));
  expect(events.at(-1).type).toBe("RUN_FINISHED");
  expect(events.find(e => e.type === "TEXT_MESSAGE_CONTENT").delta).toBe(MEDICAL_DEFLECTION);
  expect(saves).toMatchObject([{ p_user_id: user, p_rows: [
    { user_id: user, content: "diagnosis" }, { user_id: user, content: MEDICAL_DEFLECTION },
  ] }]);
  expect(new Set(rpcOwners)).toEqual(new Set([user]));
  expect(reads.length).toBeGreaterThan(5);
  for (const ids of reads) expect(new Set(ids)).toEqual(new Set([`eq.${user}`]));
  expect(new Set(globalReads)).toEqual(new Set(["select=evidence_rev&id=eq.1"]));
});

// JG-010: POST /api/ag-ui requires only `read`, yet persists coach_threads/coach_messages via
// coach_save_turn and spends Dash quota. Blocked on a dedicated `coach:write` scope migration on
// `api_tokens_scopes_known`: no existing scope in TOKEN_SCOPES covers a coach write without
// privilege escalation (`constraints:write` grants set_constraints; `log:write` grants log_water).
// It also needs an owner ruling: Settings and plugin/README.md offer `read` as "Ask the coach" today,
// so tokens people already hold would stop working.
it.fails("JG-010: a read-only connector token is refused before writing a coach turn or spending quota", async () => {
  vi.stubEnv("COACH_ENABLED", "true");
  const user = crypto.randomUUID();
  const saves: unknown[] = [];
  adminFake.client = createClient("https://example.test", "fixture", { global: {
    fetch: async (url, options) => {
      const { pathname } = new URL(String(url));
      const name = pathname.split("/").at(-1);
      if (name === "lookup_api_token") return Response.json([{ id: "tok-ro", user_id: user, scopes: ["read"] }]);
      if (pathname.includes("/rpc/")) {
        const body = JSON.parse(String(options?.body));
        if (name === "coach_save_turn") { saves.push(body); return Response.json(body.p_rows); }
        return Response.json([]);
      }
      if (options?.method === "HEAD") return new Response(null, { headers: { "content-range": "*/0" } });
      return Response.json(name === "user_settings" ? [{ time_zone: "UTC" }] : []);
    },
  } });

  const response = await POST(new Request("https://app.test/api/ag-ui", {
    method: "POST",
    headers: { authorization: "Bearer read-only-token" },
    body: JSON.stringify({
      threadId: "jg-010-thread",
      runId: "jg-010-run",
      messages: [{ id: "m1", role: "user", content: "diagnosis" }],
    }),
  }));

  await response.text();
  expect(response.status).toBe(403);
  expect(saves).toHaveLength(0);
});
