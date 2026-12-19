/** Route-edge tests for taste confirm/undo, dislike remove/undo, and onboarding events. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { ACTION_ID, expectErr, expectJson, jsonReq, rpcErr, rpcOk } from "./_helpers";

const { adminRpc, sessionRpc } = vi.hoisted(() => ({ adminRpc: vi.fn(), sessionRpc: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: adminRpc }) }));
const { requireUser } = await import("@/lib/server/auth");
const confirm = await import("@/app/api/profile/taste/confirm/route");
const confirmUndo = await import("@/app/api/profile/taste/undo/route");
const remove = await import("@/app/api/profile/taste/dislikes/remove/route");
const removeUndo = await import("@/app/api/profile/taste/dislikes/remove/undo/route");
const events = await import("@/app/api/onboarding/events/route");

const USER = "6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11";
const MSG = "0b9f8a77-3c1d-4e2f-8a6b-5d4c3b2a1f00";
const ROW = { user_id: "u1", rev: 7, cuisines: ["korean"], diet_prefs: { taste: { dislikes: ["t:soft"] } } };
const EMPTY_ROW = { ...ROW, diet_prefs: { taste: { dislikes: [] } } };
const vC = { actionId: ACTION_ID, source: "settings", dislikes: ["t:soft"], cuisines: ["korean"] };
const vR = { actionId: ACTION_ID, key: "t:soft" };
const post = (fn: (r: Request) => Promise<Response>, p: string) => (b: unknown) => fn(jsonReq(p, b));
const [cPost, cUndo, rPost, rUndo, ePost] = [
  post(confirm.POST, "/api/profile/taste/confirm"), post(confirmUndo.POST, "/api/profile/taste/undo"),
  post(remove.POST, "/api/profile/taste/dislikes/remove"), post(removeUndo.POST, "/api/profile/taste/dislikes/remove/undo"),
  post(events.POST, "/api/onboarding/events"),
];
const ev = (over: Record<string, unknown> = {}) => ({
  clientEventId: crypto.randomUUID(), at: new Date().toISOString(), flowVersion: "onboarding_v2",
  kind: "step_entered", step: "facts", ...over,
});
const nextRpc = (v: unknown) => sessionRpc.mockResolvedValueOnce(v);

async function checkDbErrs(fn: (b: unknown) => Promise<Response>, body: unknown, code: string, badPayload: unknown) {
  nextRpc(rpcErr("22023", "bad"));
  const badRes = await fn(body);
  nextRpc(rpcErr("40P01", "deadlock"));
  await expectErr(await fn(body), 502, code);
  nextRpc(rpcOk(badPayload));
  expect([badRes.status, (await fn(body)).status]).toEqual([400, 502]);
}
async function checkUndoEdge(fn: (b: unknown) => Promise<Response>, extra: Record<string, unknown>) {
  nextRpc(rpcOk({ status: "not_found" }));
  await expectErr(await fn({ actionId: ACTION_ID }), 404, "unknown_action");
  expect([(await fn({ actionId: "x" })).status, (await fn({ actionId: ACTION_ID, ...extra })).status]).toEqual([400, 400]);
}
beforeEach(() => {
  resetRateLimits();
  sessionRpc.mockReset();
  adminRpc.mockReset().mockResolvedValue(rpcOk({ inserted: 1, duplicates: 0, rejected: 0 }));
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: { rpc: sessionRpc } as never });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("taste and onboarding route edges", () => {
  const tag = (p: string, fn: (b: unknown) => Promise<Response>, spy: typeof sessionRpc, rows: [string, unknown][]) =>
    rows.map(([n, b]) => [`${p}: ${n}`, fn, b, spy] as const);
  const badRows = [
    ...tag("confirm", cPost, sessionRpc, [
      ["not uuid", { ...vC, actionId: "tap-1" }], ["non-canonical", { ...vC, dislikes: ["f:Okra"] }],
      ["unknown tag", { ...vC, dislikes: ["t:nope"] }], ["unknown cuisine", { ...vC, cuisines: ["martian"] }],
      ["repeated dislike", { ...vC, dislikes: ["t:soft", "t:soft"] }], ["no chip", { ...vC, dislikes: [], cuisines: [] }],
      ["repeated cuisine", { ...vC, cuisines: ["korean", "korean"] }], ["unknown source", { ...vC, source: "jev" }],
      ["7th cuisine", { ...vC, cuisines: ["american", "italian", "korean", "chinese", "japanese", "african", "caribbean"] }],
      ["51 dislikes", { ...vC, dislikes: Array.from({ length: 51 }, (_, i) => `f:food${i}`) }],
      ["coach no card", { ...vC, source: "coach" }], ["unknown field", { ...vC, likes: ["f:salmon"] }],
      ["card no coach", { ...vC, coach: { messageId: MSG, proposalId: "p1" } }],
      ["bad messageId", { ...vC, source: "coach", coach: { messageId: "m1", proposalId: "p1" } }],
    ]),
    ...tag("remove", rPost, sessionRpc, [
      ["not uuid", { ...vR, actionId: "tap-1" }], ["unknown tag", { ...vR, key: "t:nope" }],
      ["unknown field", { ...vR, keys: ["t:soft"] }], ["missing key", { actionId: ACTION_ID }],
      ["family > 80", { ...vR, key: `f:${"a".repeat(81)}` }], ["empty family", { ...vR, key: "f:" }],
    ]),
    ...tag("events", ePost, adminRpc, [
      ["unknown kind", { events: [ev({ kind: "answer_given" })] }],
      ["duration on enter", { events: [ev({ durationMs: 500 })] }],
      ["step on question", { events: [{ ...ev({ kind: "question_entered" }), step: "facts", question: undefined }] }],
      ["free-text step", { events: [ev({ step: "why did you skip breakfast" })] }],
      ["unknown flow", { events: [ev({ flowVersion: "onboarding_v3" })] }],
      ["unknown field", { events: [ev({ note: "the user said they hate eggs" })] }], ["empty batch", { events: [] }],
      ["negative duration", { events: [{ ...ev({ kind: "step_left" }), durationMs: -1 }] }],
      ["oversized duration", { events: [{ ...ev({ kind: "step_left" }), durationMs: 86_400_001 }] }],
      [">20 events", { events: Array.from({ length: 21 }, () => ev()) }],
    ]),
  ];
  it.each(badRows)("refuses %s with 400 and no RPC", async (_, fn, body, spy) => {
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    await expectErr(await fn(body), 400, "bad_request");
    expect(spy).not.toHaveBeenCalled();
  });

  it("taste confirm/undo stays dark until enabled, forwards id, maps refusals/errors, and undoes", async () => {
    vi.stubEnv("TASTE_CHIPS_ENABLED", "");
    await expectErr(await cPost(vC), 404, "not_enabled", "no-store");
    await expectErr(await cUndo({ actionId: ACTION_ID }), 404, "not_enabled", "no-store");
    expect(sessionRpc).not.toHaveBeenCalled();
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    const empty = { dislikes: [], cuisines: [] };
    nextRpc(rpcOk({ status: "applied", action_id: ACTION_ID, added: { dislikes: [], cuisines: ["korean"] },
      present: { dislikes: ["t:soft"], cuisines: [] }, capped: empty, undone_at: null, settings: ROW }));
    const res = await cPost({ ...vC, source: "coach", coach: { messageId: MSG, proposalId: "p1" } });
    expect(sessionRpc).toHaveBeenCalledWith("taste_chips_confirm", {
      p_user_id: "u1", p_action_id: ACTION_ID, p_source: "coach", p_dislikes: ["t:soft"], p_cuisines: ["korean"],
      p_coach: { messageId: MSG, proposalId: "p1" },
    });
    await expectJson(res, 200, { status: "applied", actionId: ACTION_ID, added: { dislikes: [], cuisines: ["korean"] },
      present: { dislikes: ["t:soft"], cuisines: [] }, capped: empty, undoneAt: null, settings: ROW }, "no-store");
    nextRpc(rpcOk({ status: "existing", action_id: ACTION_ID, added: { dislikes: ["t:soft"], cuisines: [] },
      present: empty, capped: empty, undone_at: null, settings: ROW }));
    expect(await (await cPost(vC)).json()).toMatchObject({ status: "existing", added: { dislikes: ["t:soft"], cuisines: [] } });
    for (const [status, code] of [["action_conflict", 409], ["settings_not_synced", 409],
      ["settings_unreadable", 409], ["unknown_proposal", 404], ["chip_not_proposed", 422]] as const) {
      nextRpc(rpcOk({ status }));
      await expectErr(await cPost(vC), code, status);
    }
    await checkDbErrs(cPost, vC, "taste_confirm_failed", { status: "applied" });
    const out = { removed: { dislikes: ["t:bitter"], cuisines: [] }, gone: { dislikes: ["t:soft"], cuisines: [] } };
    nextRpc(rpcOk({ status: "undone", action_id: ACTION_ID, undone_at: "2026-10-06T00:00:00Z", ...out, settings: ROW }));
    const uRes = await cUndo({ actionId: ACTION_ID });
    expect(sessionRpc).toHaveBeenLastCalledWith("taste_chips_undo", { p_user_id: "u1", p_action_id: ACTION_ID });
    await expectJson(uRes, 200, { status: "undone", actionId: ACTION_ID, undoneAt: "2026-10-06T00:00:00Z", ...out, settings: ROW });
    await checkUndoEdge(cUndo, { keys: ["t:soft"] });
  });
  it("dislike remove/undo works dark, accepts non-canonical key, never logs key, and maps undo outcomes", async () => {
    const rmOk = (status: string, key = "t:soft") => rpcOk({ status, action_id: ACTION_ID, key, settings: EMPTY_ROW });
    nextRpc(rmOk("removed", "f:Okra"));
    const nonCanon = await rPost({ ...vR, key: "f:Okra" });
    expect(sessionRpc).toHaveBeenCalledWith("taste_dislike_remove", { p_user_id: "u1", p_action_id: ACTION_ID, p_key: "f:Okra" });
    expect([nonCanon.status, await nonCanon.json()]).toEqual([200, expect.objectContaining({ status: "removed", key: "f:Okra" })]);
    nextRpc(rmOk("removed"));
    await expectJson(await rPost(vR), 200, { status: "removed", actionId: ACTION_ID, key: "t:soft", settings: EMPTY_ROW }, "no-store");
    for (const s of ["already_gone", "existing"]) {
      nextRpc(rmOk(s));
      expect(await (await rPost(vR)).json()).toMatchObject({ status: s });
    }
    for (const s of ["action_conflict", "settings_not_synced", "settings_unreadable"]) {
      nextRpc(rpcOk({ status: s }));
      await expectErr(await rPost(vR), 409, s);
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await checkDbErrs(rPost, vR, "taste_dislike_remove_failed", { status: "removed" });
    for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain("t:soft");
    const uOk = (status: string, restored: boolean, capped: boolean) =>
      rpcOk({ status, action_id: ACTION_ID, key: "t:soft", restored, capped, settings: EMPTY_ROW });
    nextRpc(uOk("undone", true, false));
    const uRes = await rUndo({ actionId: ACTION_ID });
    expect(sessionRpc).toHaveBeenLastCalledWith("taste_dislike_remove_undo", { p_user_id: "u1", p_action_id: ACTION_ID });
    await expectJson(uRes, 200,
      { status: "undone", actionId: ACTION_ID, key: "t:soft", restored: true, capped: false, settings: EMPTY_ROW });
    nextRpc(uOk("undone", false, true));
    const capped = await (await rUndo({ actionId: ACTION_ID })).json();
    nextRpc(uOk("already_undone", true, false));
    expect([capped, await (await rUndo({ actionId: ACTION_ID })).json()])
      .toEqual([expect.objectContaining({ restored: false, capped: true }),
        expect.objectContaining({ status: "already_undone", restored: true })]);
    await checkUndoEdge(rUndo, { key: "t:soft" });
  });
  it("onboarding events accept vocabulary via admin RPC, return counts, and degrade logging code only", async () => {
    vi.mocked(requireUser).mockResolvedValue({ userId: USER, client: { rpc: sessionRpc } as never });
    const base = () => ({ clientEventId: crypto.randomUUID(), at: new Date().toISOString(), flowVersion: "onboarding_v2" });
    expect((await ePost({ events: [{ ...base(), kind: "pilot_arm_assigned", pilotArm: "treatment" }] })).status).toBe(202);
    expect(adminRpc).toHaveBeenCalledWith("record_onboarding_events_for", { p_user_id: USER, p_events: [
      expect.objectContaining({ kind: "pilot_arm_assigned", pilot_arm: "treatment", step: null, question: null, duration_ms: null }),
    ] });
    expect((await ePost({ events: [{ ...base(), kind: "question_left", question: "goal", durationMs: 4200 }] })).status).toBe(202);
    expect(adminRpc).toHaveBeenLastCalledWith("record_onboarding_events_for", { p_user_id: USER, p_events: [
      expect.objectContaining({ kind: "question_left", question: "goal", duration_ms: 4200, step: null, pilot_arm: null }),
    ] });
    adminRpc.mockResolvedValueOnce(rpcOk({ inserted: 1, duplicates: 1, rejected: 1 }));
    await expectJson(await ePost({ events: [ev(), ev(), ev()] }), 202, { accepted: 2, rejected: 1 });
    adminRpc.mockResolvedValueOnce(rpcErr("40P01"));
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expectJson(await ePost({ events: [ev()] }), 202, { accepted: 0, rejected: 1 });
    expect(spy).toHaveBeenCalledWith("onboarding events: insert failed; answered 202", expect.objectContaining({ code: "40P01" }));
    for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain("facts");
  });
});
