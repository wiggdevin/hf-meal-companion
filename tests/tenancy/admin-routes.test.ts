/** Spec 3.5 route-level canary: admin-client routes run for A while B holds canary rows. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, userClient, type TestUser } from "../helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor } from "../log/fixtures";
import { LB_PER_KG } from "@/lib/health/units";
import { applyLogEntry } from "@/lib/server/log";
import { issueSourceToken } from "@/lib/server/health-tokens";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { mintToken, toBytea } from "@/lib/server/tokens";
import { accountSnapshot, purge } from "./seed";
import { assertLocalTargets } from "./target-guard";
import { authReq, mustInsert, snapB } from "./_admin-canary-helpers";

const prompts: string[] = [];
vi.mock("@/lib/ai/adapter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/adapter")>()),
  generateStructured: vi.fn(async (...args: unknown[]) => {
    prompts.push(JSON.stringify(args, (_k, v: unknown) => (v !== null && typeof v === "object"
      && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype ? undefined : v)));
    if (prompts.at(-1)?.includes("shorter routine today")) return {reply:"Keep the same warm-up.",proposal:"short"};
    return { kind: "final", text: "Eat rice.", suggestions: [] };
  }),
}));

const { POST: routineChat } = await import("@/app/api/health/routine/chat/route");
const { POST: coachPOST } = await import("@/app/api/coach/route");
const { POST: mcpPOST } = await import("@/app/api/mcp/route");
const { POST: ingestPOST } = await import("@/app/api/health/ingest/route");
const { POST: tokensPOST } = await import("@/app/api/health/tokens/route");
const { DELETE: tokenDELETE } = await import("@/app/api/health/tokens/[id]/route");
const { POST: ouraSync } = await import("@/app/api/health/oura/sync/route");
const { POST: ouraDisconnect } = await import("@/app/api/health/oura/disconnect/route");
const { POST: ouraStartPOST } = await import("@/app/api/health/oura/start/route");
const { GET: ouraCallback } = await import("@/app/api/health/oura/callback/route");
const { POST: logCommitPOST } = await import("@/app/api/log/commit/route");
const lbOf = (kg: number) => kg * LB_PER_KG;
const { POST: weighInPOST, DELETE: weighInDELETE } = await import("@/app/api/health/weigh-in/route");

const db = () => adminClient();
const ouraStart = async (request: Request): Promise<Response> => {
  const res = await ouraStartPOST(new Request(request, { method: "POST" }));
  if (!res.ok) return res;
  return new Response(null, { status: 302, headers: { location: ((await res.json()) as { url: string }).url } });
};
const CANARY = `canary-${crypto.randomUUID()}`;
const [B_DAY, B_KCAL_TRAIN, B_TDEE] = ["2020-02-02", 3737, 3939];
const insert = async (table: string, row: Record<string, unknown>) =>
  String((await mustInsert<{ id?: string }>(table, row)).id ?? "");
const req = (path: string, cookie: string, method = "GET", body?: unknown) => authReq({ cookie }, path, { method, body });

describe.skipIf(!HAS_BRANCH || !HAS_DB)("admin-client routes answer only for their caller", () => {
  let a: TestUser;
  let b: TestUser;
  let asB: SupabaseClient;
  let [aCookie, bCookie, bSource, bThread] = ["", "", "", ""];
  const keepB = (fn: () => Promise<void>) => snapB(b.id, fn);

  beforeAll(async () => {
    assertLocalTargets();
    pointRequestClientAtBranch();
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    const asA = await userClient(a);
    asB = await userClient(b);
    [aCookie, bCookie] = await Promise.all([sessionCookieFor(asA), sessionCookieFor(asB)]);
    const foodId = await insert("user_foods", { user_id: b.id, name: `${CANARY} food`, kind: "custom" });
    const refId = await insert("food_refs", { kind: "user", user_food_id: foodId });
    await insert("user_food_prefs", { user_id: b.id, food_ref_id: refId, status: "eats", note: CANARY });
    bSource = await insert("health_sources", { user_id: b.id, kind: "oura", device_label: CANARY, oauth: CANARY });
    await insert("health_samples", {
      user_id: b.id, source_id: bSource, type: "body_mass", value: 91.234, unit: "kg",
      start_time: `${B_DAY}T08:00:00Z`, end_time: `${B_DAY}T08:00:00Z`, tz: "UTC",
      device_label: "manual", vendor_sample_id: `manual:${B_DAY}`,
    });
    bThread = await insert("coach_threads", { user_id: b.id, title: CANARY });
    await insert("coach_messages", { thread_id: bThread, user_id: b.id, role: "user", seq: 1, content: CANARY });
  });
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("OURA_CLIENT_ID", "cid");
    vi.stubEnv("OURA_CLIENT_SECRET", "secret");
    vi.stubEnv("OURA_REDIRECT_URI", "https://app.test/api/health/oura/callback");
  });
  afterAll(async () => { vi.unstubAllEnvs(); await purge([a.id, b.id]); });

  it("routine chat uses only the caller's supplied context, ignoring other accounts", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER","gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED","1");
    prompts.length=0;
    const prompt={question:"A shorter routine today?",summary:"A planned lift",consent:true,turns:[]};
    await keepB(async()=>{
      const send=(body:unknown)=>routineChat(req("/api/health/routine/chat",aCookie,"POST",body));
      const res=await send(prompt);
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain(CANARY);
      expect((await send({...prompt,user_id:b.id})).status).toBe(400);
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).not.toContain(CANARY);
    });
  });

  it("coach route: A's turn carries no canary of B's, and B's thread id gets A nothing", async () => {
    const turn = async (cookie: string, threadId: string | null, text = "which food on my eats list has the most fiber") => {
      const res = await coachPOST(req("/api/coach", cookie, "POST", {
        threadId, messageId: crypto.randomUUID(), text,
      }));
      return { status: res.status, body: await res.text() };
    };
    expect((await turn(bCookie, null)).status).toBe(200);
    expect(prompts.join("\n")).toContain(CANARY);
    prompts.length = 0;
    await keepB(async () => {
      const [fresh, stolen] = [await turn(aCookie, null), await turn(aCookie, bThread)];
      expect(fresh.status).toBe(200);
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts.join("\n")).not.toContain(CANARY);
      expect(fresh.body + stolen.body).not.toContain(CANARY);
    });
  });

  it("coach route: the app reads out the list of its caller only, and calls no model", async () => {
    const read = async (cookie: string) => (await coachPOST(req("/api/coach", cookie, "POST", {
      threadId: null, messageId: crypto.randomUUID(), text: "what is on my eats list",
    }))).text();
    prompts.length = 0;
    expect(await read(bCookie)).toContain(CANARY);
    expect(await read(aCookie)).toContain("Nothing is on your Favored list.");
    expect(prompts).toEqual([]);
  });

  it("MCP route: A's token reads and writes only A's account", async () => {
    const tokenFor = async (userId: string) => {
      const { raw, hash } = mintToken();
      await insert("api_tokens", { user_id: userId, label: "tenancy", token_hash: toBytea(hash), scopes: ["read", "constraints:write"] });
      return raw;
    };
    const [aToken, bToken] = [await tokenFor(a.id), await tokenFor(b.id)];
    let id = 0;
    const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
      const res = await mcpPOST(new Request("https://app.test/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`, "content-type": "application/json",
          accept: "application/json, text/event-stream", "x-real-ip": "10.0.0.2",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
      }));
      expect(res.status).toBe(200);
      return res.text();
    };
    await insert("target_profiles", {
      user_id: b.id, effective_from: "2020-01-01", kcal_train: B_KCAL_TRAIN, kcal_rest: 1800,
      authored_by: "user", mode: "grams", protein_g: 100, fat_g: 60, carb_g: 200, protein_g_min: 100,
    });
    await insert("expenditure_estimates", {
      user_id: b.id, local_date: "2020-01-02", engine_version: "tenancy", status: "estimating", tdee_kcal: B_TDEE, reason: CANARY,
    });
    await db().from("constraint_profiles").delete().eq("user_id", b.id);
    await insert("constraint_profiles", { user_id: b.id, notes: CANARY });
    const bSees: [string, string][] = [
      ["list_coach_messages", CANARY], ["get_constraints", CANARY], ["get_targets", String(B_KCAL_TRAIN)],
      ["get_expenditure_status", String(B_TDEE)], ["get_body_data", "91.234"],
    ];
    const argsFor = (name: string) => (name === "get_body_data" ? { from: B_DAY, to: B_DAY } : {});
    for (const [name, value] of bSees) expect(await call(bToken, name, argsFor(name))).toContain(value);
    await keepB(async () => {
      for (const [name, value] of bSees) {
        const forA = await call(aToken, name, argsFor(name));
        expect(forA).not.toContain(value);
        expect(forA).not.toContain(CANARY);
      }
      const note = `a-note-${crypto.randomUUID()}`;
      expect(await call(aToken, "set_constraints", { baseRev: 0, notes: note })).toContain("ok");
      const own = await db().from("constraint_profiles").select("notes").eq("user_id", a.id).single();
      expect(own.error).toBeNull();
      expect(own.data?.notes).toBe(note);
    });
  });

  it("health ingest: A's token writes samples under A only", () => keepB(async () => {
    const { raw, hash } = issueSourceToken();
    const aSource = await insert("health_sources", {
      user_id: a.id, kind: "apple_health_shortcut", device_label: "tenancy", token_hash: toBytea(hash),
    });
    const res = await ingestPOST(new Request("https://app.test/api/health/ingest", {
      method: "POST",
      headers: { authorization: `Bearer ${raw}`, "content-type": "application/json", "x-real-ip": "10.0.0.1" },
      body: JSON.stringify({
        source_kind: "apple_health_shortcut", sent_at: new Date().toISOString(), tz: "UTC",
        samples: [{
          type: "step_count", value: 777, unit: "count", start_time: "2020-03-03T10:00:00Z",
          end_time: "2020-03-03T11:00:00Z", vendor_sample_id: `tenancy-${crypto.randomUUID()}`,
        }],
      }),
    }));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain(CANARY);
    const written = await db().from("health_samples").select("user_id, source_id").eq("source_id", aSource);
    expect(written.error).toBeNull();
    expect(written.data).toEqual([{ user_id: a.id, source_id: aSource }]);
  }));

  it("health tokens: A's new source is hers, and A cannot revoke B's source by id", () => keepB(async () => {
    const issued = await tokensPOST(req("/api/health/tokens", aCookie, "POST", { kind: "health_auto_export", device_label: "tenancy" }));
    expect(issued.status).toBe(200);
    const { source } = await issued.json() as { source: { id: string } };
    expect((await db().from("health_sources").select("user_id").eq("id", source.id).single()).data?.user_id).toBe(a.id);
    const revoke = await tokenDELETE(req(`/api/health/tokens/${bSource}`, aCookie, "DELETE"), { params: Promise.resolve({ id: bSource }) });
    expect(revoke.status).toBe(404);
    expect(await revoke.text()).not.toContain(CANARY);
  }));

  it("oura sync ignores account and source IDs in the body", () => keepB(async () => {
    const res = await ouraSync(req("/api/health/oura/sync?preview=1", aCookie, "POST", { user_id: b.id, source_id: bSource }));
    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain(CANARY);
  }));

  it("oura disconnect: A's call leaves B's Oura source and tokens alone", () => keepB(async () => {
    expect((await ouraDisconnect(req("/api/health/oura/disconnect", aCookie, "POST"))).status).toBe(404);
  }));

  it("oura start: the state it issues belongs to A", () => keepB(async () => {
    expect((await ouraStart(req("/api/health/oura/start", aCookie))).status).toBe(302);
    const states = await db().from("oauth_states").select("user_id").in("user_id", [a.id, b.id]);
    expect(states.error).toBeNull();
    expect(states.data).toEqual([{ user_id: a.id }]);
  }));

  it("oura callback: A's state stores one Oura source under A, twice over, and B's is untouched", async () => {
    vi.stubEnv("HEALTH_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64"));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://api.ouraring.com/oauth/token") {
        const body = { access_token: "at-a", refresh_token: "rt-a", expires_in: 86400, scope: "daily personal" };
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return url.startsWith("https://api.ouraring.com/") ? new Response(JSON.stringify({ data: [] }), { status: 200 }) : real(input, init);
    }) as typeof fetch);
    const connect = async (cookie = aCookie) => {
      const loc = (await ouraStart(req("/api/health/oura/start", aCookie))).headers.get("location") ?? "";
      const state = new URL(loc).searchParams.get("state");
      const cb = await ouraCallback(new Request(`https://app.test/api/health/oura/callback?state=${state}&code=code-a`, { headers: { cookie } }));
      return cb.headers.get("location");
    };
    try {
      await keepB(async () => {
        expect(await connect(bCookie)).toBe("https://app.test/settings?oura=error&reason=bad_state");
        expect(await connect("")).toBe("https://app.test/settings?oura=error&reason=signed_out");
        expect(await connect()).toBe("https://app.test/settings?oura=connected");
        expect(await connect()).toBe("https://app.test/settings?oura=connected");
        const sources = await db().from("health_sources").select("user_id, oauth, revoked_at")
          .eq("kind", "oura").in("user_id", [a.id, b.id]);
        expect(sources.error).toBeNull();
        const mine = (sources.data ?? []).filter((s) => s.user_id === a.id);
        expect(mine).toHaveLength(1);
        expect(mine[0].revoked_at).toBeNull();
        expect(mine[0].oauth).toEqual(expect.any(String));
        expect(mine[0].oauth).not.toContain("at-a");
      });
    } finally { vi.unstubAllGlobals(); }
  });

  it("log commit: A's commit on B's entry id changes nothing of B's and returns no canary", async () => {
    const food = await seedCatalogFood(db(), a.id, {
      sourceId: `tenancy-log-${crypto.randomUUID()}`, description: "Tenancy log food", per100g: { energy_kcal: 100 },
    });
    const [entryId, itemId, day] = [crypto.randomUUID(), crypto.randomUUID(), "2020-05-05"];
    await applyLogEntry(asB, b.id, {
      entry_id: entryId, eaten_at: `${day}T12:00:00.000Z`, tz: "UTC", local_date: day, slot: "meal-1",
      method: "search", note: CANARY, items: [{ id: itemId, seq: 1, food_ref_id: food.foodRefId, qty: 1, unit: "g", grams: 50 }],
    });
    await keepB(async () => {
      expect(JSON.stringify(accountSnapshot(b.id))).toContain(CANARY);
      const res = await logCommitPOST(req("/api/log/commit", aCookie, "POST", {
        entry_id: entryId, base_rev: 1, eaten_at: `${day}T12:00:00.000Z`, tz: "UTC", local_date: day,
        slot: "meal-1", method: "search", note: "overwrite",
        items: [{ id: itemId, seq: 1, food_ref_id: food.foodRefId, qty: 1, unit: "g", grams: 999 }],
      }));
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toContain(CANARY);
    });
    await dropCatalogFoods(db(), "tenancy-log-");
  });

  it("weigh-in: A's save and A's delete on B's day leave B's weigh-in", () => keepB(async () => {
    const save = async (lb: number) => (await weighInPOST(req("/api/health/weigh-in", aCookie, "POST", { localDate: B_DAY, tz: "UTC", lb }))).json();
    // B has a weight on that day, and A is not told so.
    expect([await save(150), await save(151)]).toMatchObject([{ kg: 68.039, replacedKg: null }, { kg: 68.492, replacedKg: 68.039 }]);
    expect((await weighInDELETE(req(`/api/health/weigh-in?date=${B_DAY}`, aCookie, "DELETE"))).status).toBe(204);
    expect((await db().from("health_samples").select("id").eq("user_id", a.id).eq("vendor_sample_id", `manual:${B_DAY}`)).data)
      .toEqual([]);
  }));

  it("weigh-in: an Undo writes and deletes only over the weight it has seen, and never B's", () => keepB(async () => {
    const save = async (body: object) => (await weighInPOST(req("/api/health/weigh-in", aCookie, "POST", { localDate: B_DAY, tz: "UTC", ...body }))).status;
    const remove = async (lb: number) => (await weighInDELETE(req(`/api/health/weigh-in?date=${B_DAY}&lb=${lb}`, aCookie, "DELETE"))).status;
    const held = async () => (await db().from("health_samples").select("value").eq("user_id", a.id).eq("vendor_sample_id", `manual:${B_DAY}`)).data?.map((r) => Number(r.value));
    // 91.234 kg is B's weight on that day.
    expect([await save({ lb: 150, over: [lbOf(91.234), 140] }), await remove(lbOf(91.234)), await held()]).toEqual([409, 404, []]);
    expect([await save({ lb: 150, over: [160, null] }), await held()]).toEqual([200, [68.039]]);
    expect([await save({ lb: 140, over: [160, null] }), await remove(160), await held()]).toEqual([409, 409, [68.039]]);
    expect([await save({ lb: 140.4, over: [150, 130] }), await held()]).toEqual([200, [63.684]]);
    expect([await remove(140.4), await held()]).toEqual([204, []]);
  }));
});
