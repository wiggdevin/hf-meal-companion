// Target revision retry outbox, lost-answer switching, typed 422 refusals, estimator-client guards,
// caches, fetchTargets envelope, proposal refusals, trend mount gate, and pull-only sync entities.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultStore, __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { DB_VERSION } from "@/lib/sync/idb";
import { decodeKey, encodeKey } from "@/lib/sync/keys";
import { MergeRefusedError, mergeEntity, NEVER_MERGED } from "@/lib/sync/merge";
import { ENTITIES } from "@/lib/sync/types";
import { settingsWithTargetRevision } from "@/lib/targets/revision";
import type { TargetRevision } from "@/lib/types";
import { completeSettings, REV_1, REV_2, sampleRevision, stubLocalStorage, UID_A, UID_B, WEEKDAYS } from "./_harness";

const enqueue = vi.fn();
vi.mock("@/lib/sync/outbox", async () => ({
  ...(await vi.importActual<typeof import("@/lib/sync/outbox")>("@/lib/sync/outbox")),
  enqueue: (...a: unknown[]) => enqueue(...a),
}));
const { drainPendingTargetRevisions: drain, persistDerivedTargetRevision: persist, persistDerivedTargetRevisionSet: persistSet,
  readPendingTargetRevisions: readQ, restoreTargetRevisionOnline, TargetFloorError, TargetMacroError,
  TargetRevisionQueuedError, TargetSaveRefusedError } = await import("@/lib/targets/client");
const { decideProposalOnline, EXPENDITURE_CACHE_NAME, enqueueGuarded, fetchExpenditure, fetchTargets,
  postTargets, PullOnlyEntityError, readCache, shouldMountWeightTrend, writeCache } = await import("@/lib/estimator-client");
const { refusalMessage } = await import("@/lib/targets/refusal");

const [REV, UUID] = [sampleRevision(), "3f2504e0-4f89-11d3-9a0c-0305e82c3301"];
const SENTENCE = "That is below your minimum of 1900 kcal a day. Choose 1900 or more.";
const TARGETS = { id: "t1", mode: "grams" as const, raisedToFloor: false,
  resolved: { training: { kcal: 2400, protein: 135, fat: 70, carbs: 250 },
    rest: { kcal: 2100, protein: 135, fat: 70, carbs: 190 } } };
const jRes = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const refuse = (body: unknown = { error: "below_floor", message: SENTENCE, floor: "kcal", dayType: "rest", minimum: 1900 }) =>
  jRes(body, 422);
const down = () => vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
const acceptSwitch = () => vi.fn<typeof fetch>(async () => { bindAccount(UID_B); return Response.json({ revision: REV }); });
const inp = (weightKg = 60) => ({ settings: { ...loadStore().settings, weightKg }, latestWeighInKg: weightKg,
  today: "2026-09-19", trainingWeekdays: WEEKDAYS, source: "derived" as const });
const weights = (f: { mock: { calls: unknown[][] } }) =>
  f.mock.calls.map((c) => (JSON.parse(String((c[1] as RequestInit).body)) as { settings: { weightKg: number } }).settings.weightKg);
let h: AccountHandle;
let store: Map<string, string>;
const backToA = () => { unbindAccount(); h = bindAccount(UID_A); return h; };
const q60 = () => expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: down() }))
  .rejects.toBeInstanceOf(TargetRevisionQueuedError);

beforeEach(async () => {
  h = await resetTestAccount(UID_A);
  enqueue.mockReset();
  globalThis.indexedDB = new IDBFactory();
  store = stubLocalStorage();
  vi.stubGlobal("navigator", { onLine: true });
  __resetStoreCache();
  saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true });
});

describe("target revision retry outbox and account switching", () => {
  it("queues failed writes account-scoped, retries with requestId, refreshes cache, and keeps id on direct retry", async () => {
    await q60();
    const q = await readQ(h);
    expect([q.length, q[0].ownerId]).toEqual([1, UID_A]);
    const retry = jRes({ revision: REV });
    await expect(drain(h, { fetchImpl: retry })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(JSON.parse(String(retry.mock.calls[0][1]?.body))).toMatchObject({ requestId: q[0].requestId });
    expect(loadStore().settings.activeTargetProfile).toEqual(REV);
    const [reqId, lost] = ["00000000-0000-4000-8000-0000000000aa",
      vi.fn<typeof fetch>(async () => { throw new TypeError("network lost"); })];
    await expect(persist(inp(), lost, h, reqId)).rejects.toThrow();
    const ok = jRes({ revision: REV });
    await expect(persist(inp(), ok, h, reqId)).resolves.toEqual(REV);
    expect([lost, ok].map((f) => JSON.parse(String(f.mock.calls[0][1]?.body)).requestId)).toEqual([reqId, reqId]);
  });
  it.each(["queued", "direct"] as const)("replays accepted newer revision over older queued one (%s)", async (mode) => {
    await q60();
    const call = mode === "queued" ? persistSet(inp(61), { queueOnFailure: true, fetchImpl: acceptSwitch() })
      : persist(inp(61), acceptSwitch(), h);
    await expect(call).rejects.toBeInstanceOf(AccountChanged);
    const [a, dr] = [backToA(), jRes({ revision: REV })];
    await drain(a, { fetchImpl: dr });
    expect(weights(dr)).toEqual([61]);
    if (mode === "queued") expect(await readQ(a)).toEqual([]);
  });
  it("keeps a newer target's pins and days when a waiting weigh-in is sent", async () => {
    const apply = (revision: unknown, trainingWeekdays: number[], today = "2026-09-19") => saveStore({ ...loadStore(),
      settings: settingsWithTargetRevision({ ...loadStore().settings, trainingWeekdays }, revision as TargetRevision, today) }, { silent: true });
    const other = (id: string, revision: number, trainingKcal: number, trainingWeekdays: number[], effectiveFrom: string) => sampleRevision({
      id, revision, source: "manual", effectiveFrom, pins: { trainingKcal, restKcal: null, proteinG: null }, inputs: { ...REV.inputs, trainingWeekdays } });
    const sent = (f: ReturnType<typeof jRes>) => JSON.parse(String(f.mock.calls[0][1]?.body));
    apply(REV, WEEKDAYS); await q60();
    const [queued] = await readQ(h);
    // Nothing newer: sent as it was made.
    await drain(h, { fetchImpl: down() });
    const same = down(); await drain(h, { fetchImpl: same });
    expect(sent(same)).toEqual(queued.body);
    // Another account's target, opened in between, changes nothing.
    unbindAccount(); bindAccount(UID_B);
    saveStore({ ...defaultStore(), settings: completeSettings({ trainingWeekdays: [0] }) }, { silent: true });
    apply(other(REV_1, 9, 3000, [0], "2026-09-19"), [0]);
    const a = backToA();
    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true });
    apply(REV, WEEKDAYS);
    // Another phone changed the target on the next day only: the weigh-in's own day keeps its target.
    apply(other(REV_1, 4, 2600, [0], "2026-09-20"), [0], "2026-09-20");
    const nextDay = down(); await drain(a, { fetchImpl: nextDay });
    expect(sent(nextDay)).toEqual(queued.body);
    // It also set a pin and other days on the weigh-in's own day.
    apply(other(REV_2, 3, 2300, [1, 2, 3], "2026-09-19"), [0], "2026-09-20");
    const retry = jRes({ revision: sampleRevision({ id: UUID, revision: 4 }) });
    await expect(drain(a, { fetchImpl: retry })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(sent(retry)).toMatchObject({ requestId: queued.requestId, effectiveFrom: "2026-09-19", latestWeighInKg: 60,
      source: "manual", trainingWeekdays: [1, 2, 3], settings: { trainingKcal: 2300, restKcal: null } });
  });
  it("retires queued write on direct success, never queues restore, keeps queued write on direct failure", async () => {
    await q60();
    await persist(inp(61), jRes({ revision: REV }), h);
    expect(await readQ(h)).toEqual([]);
    await q60();
    const before = await readQ(h);
    await expect(restoreTargetRevisionOnline("rev-1", "2026-09-19", acceptSwitch(), h)).rejects.toBeInstanceOf(AccountChanged);
    expect(await readQ(backToA())).toEqual(before);
    await expect(persist(inp(61), down(), h)).rejects.toThrow();
    expect(await readQ(h)).toEqual(before);
  });
});

describe("typed 422 refusals and drain dropping", () => {
  it("throws TargetFloorError/TargetMacroError without queueing, drops on drain, keeps 503", async () => {
    const err = await persistSet(inp(), { fetchImpl: refuse(), account: h, queueOnFailure: true }).catch((e: unknown) => e);
    expect([err instanceof TargetFloorError, err instanceof TargetSaveRefusedError, err instanceof TargetRevisionQueuedError])
      .toEqual([true, true, false]);
    expect(err).toMatchObject({ status: 422, code: "below_floor", floor: "kcal", dayType: "rest", minimum: 1900, message: SENTENCE });
    expect(await readQ(h)).toEqual([]);
    const msg = "Your calories and macros don't add up: they make 2120 kcal. Change one of them.";
    for (const error of ["kcal_mismatch", "invalid_macros"]) {
      const c = await persistSet(inp(), { fetchImpl: refuse({ error, message: msg }), account: h, queueOnFailure: true })
        .catch((e: unknown) => e);
      expect([c instanceof TargetMacroError, refusalMessage(c, "fallback"), await readQ(h)]).toEqual([true, msg, []]);
      expect(c).toMatchObject({ status: 422, code: error, message: msg });
    }
    await q60();
    await expect(drain(h, { fetchImpl: down() })).resolves.toEqual({ posted: 0, pending: 1 });
    const [refused, later] = [refuse(), refuse()];
    await expect(drain(h, { fetchImpl: refused })).resolves.toEqual({ posted: 0, pending: 0 });
    await drain(h, { fetchImpl: later });
    expect([refused.mock.calls.length, later.mock.calls.length, await readQ(h), loadStore().settings.activeTargetProfile ?? null])
      .toEqual([1, 0, [], null]);
    await q60();
    await expect(drain(h, { fetchImpl: refuse({ error: "kcal_mismatch", message: msg }) }))
      .resolves.toEqual({ posted: 0, pending: 0 });
  });
  it("falls back to plain refusal on unreadable floor body and surfaces typed refusals from postTargets", async () => {
    for (const body of [{ error: "below_floor" }, { error: "below_floor", message: SENTENCE, floor: "carbs", dayType: "rest",
      minimum: 1 }, "nope"]) {
      const err = await persistSet(inp(), { fetchImpl: refuse(body), account: h }).catch((e: unknown) => e);
      expect([err instanceof TargetSaveRefusedError, err instanceof TargetFloorError, (err as Error).message])
        .toEqual([true, false, "save targets failed: 422"]);
    }
    const err = await postTargets({ mode: "grams", effectiveFrom: "2026-09-19", kcalTrain: 1500, kcalRest: 1500,
      grams: { proteinG: 100, fatG: 50, carbG: 150 } }, refuse()).catch((e: unknown) => e);
    expect([err instanceof TargetFloorError, refusalMessage(err, "Couldn't save")]).toEqual([true, SENTENCE]);
    const req = { mode: "percent" as const, effectiveFrom: "2026-09-19", kcalTrain: 2000, kcalRest: 2000,
      percent: { proteinPct: 30, fatPct: 30, carbPct: 40 } };
    await expect(postTargets(req, vi.fn(async () => new Response(null, { status: 500 })))).rejects.toThrow("save targets failed: 500");
    const other = await postTargets(req, refuse({ error: "adult_only" })).catch((e: unknown) => e);
    expect([other instanceof TargetSaveRefusedError, other instanceof TargetFloorError, refusalMessage(other, "Couldn't save")])
      .toEqual([true, false, "Couldn't save"]);
  });
});

describe("estimator-client and pull-only sync entities", () => {
  it("registers target entities as UUID-keyed, never-merged (IDB v1), and refuses outbox enqueue", async () => {
    expect(DB_VERSION).toBe(1);
    for (const entity of ["target_profiles", "target_proposals"] as const) {
      expect([ENTITIES.includes(entity), NEVER_MERGED.has(entity), encodeKey(entity, { id: UUID.toUpperCase() }),
        decodeKey(entity, UUID)]).toEqual([true, true, UUID, { id: UUID }]);
      expect(() => mergeEntity(entity, { id: UUID }, { id: UUID }, "2026-09-11T00:00:00.000Z",
        "2026-09-11T00:00:01.000Z")).toThrow(MergeRefusedError);
      await expect(enqueueGuarded(h, { op_id: "o1", entity, entity_id: "x", kind: "update",
        base_rev: 1, payload: {}, client_ts: "2026-09-11T00:00:00.000Z" })).rejects.toBeInstanceOf(PullOnlyEntityError);
    }
    expect(enqueue).not.toHaveBeenCalled();
    enqueue.mockResolvedValue({});
    await enqueueGuarded(h, { op_id: "o1", entity: "water_log", entity_id: "2026-09-11",
      kind: "update", base_rev: 1, payload: {}, client_ts: "2026-09-11T00:00:00.000Z" });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
  it("caches with asOf date, survives bad JSON, falls back offline, and stamps local day (A051)", async () => {
    writeCache(h, EXPENDITURE_CACHE_NAME, { status: "estimating" }, "2026-09-11");
    expect(readCache(h, EXPENDITURE_CACHE_NAME)).toEqual({ asOf: "2026-09-11", value: { status: "estimating" } });
    store.set(`smc:u:${h.userId}:expenditure`, "{not json");
    expect(readCache(h, EXPENDITURE_CACHE_NAME)).toBeNull();
    writeCache(h, EXPENDITURE_CACHE_NAME, { status: "estimating" }, "2026-09-10");
    expect(await fetchExpenditure(h, async () => { throw new Error("offline"); }))
      .toEqual({ asOf: "2026-09-10", value: { status: "estimating" }, stale: true });
    const tz = process.env.TZ;
    process.env.TZ = "America/Denver";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-06T01:30:00.000Z"));
    try {
      const out = await fetchExpenditure(h, jRes({ status: "estimating" }));
      expect([out?.asOf, readCache(h, EXPENDITURE_CACHE_NAME)?.asOf]).toEqual(["2026-10-05", "2026-10-05"]);
    } finally { vi.useRealTimers(); if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });
  it("unwraps ready/legacy/needs_profile envelopes and rejects network, 5xx, or malformed answers", async () => {
    expect([await fetchTargets(jRes({ status: "ready", target: TARGETS })), await fetchTargets(jRes(TARGETS)),
      await fetchTargets(jRes({ status: "needs_profile", target: null }))]).toEqual([TARGETS, TARGETS, null]);
    await expect(fetchTargets(async () => { throw new Error("offline"); })).rejects.toThrow();
    for (const [b, s] of [[{}, 500], [{ status: "ready", target: { id: "x" } }, 200],
      [{ status: "other", target: null }, 200], [{}, 200]] as const) await expect(fetchTargets(jRes(b, s))).rejects.toThrow();
  });
  it.each([
    [422, "below_floor", "That is below your minimum of 1900 kcal a day. Choose 1900 or more."],
    [409, "profile_required", "Finish your profile first."], [409, "conflict", "This proposal was already decided."],
    [409, "rate_not_eligible", "Your health answers changed. A new suggestion will follow at maintenance."],
    [409, "stale_proposal", "Your targets changed after this suggestion was made. A new one will follow."],
  ])("preserves server message for proposal refusal %i %s", async (status, error, message) => {
    await expect(decideProposalOnline("pr1", "approve", jRes({ error, message }, status)))
      .rejects.toMatchObject({ name: "ProposalRefusedError", status, code: error, message });
  });
  it("falls back for unexplained refusals, refuses offline, and gates weight trend mount", async () => {
    await expect(decideProposalOnline("pr1", "approve", jRes({ error: "other" }, 409))).rejects.toThrow("decide failed: 409");
    await expect(decideProposalOnline("pr1", "approve", jRes({ error: "internal" }, 500))).rejects.toThrow("decide failed: 500");
    vi.stubGlobal("navigator", { onLine: false });
    await expect(decideProposalOnline("pr1", "approve")).rejects.toThrow(/connection/i);
    expect([["burn_in", 40], ["estimating", 19], ["estimating", 20], ["held", 25]]
      .map(([s, n]) => shouldMountWeightTrend(s as "burn_in", n as number))).toEqual([false, false, true, true]);
    expect([["burn_in", 8, "provisional"], ["estimating", 14, "adaptive"], ["held", 3, "provisional"],
      ["burn_in", 40, "starting"], ["held", 40, "starting"], ["estimating", 19, null], ["estimating", 20, undefined]]
      .map(([s, n, p]) => shouldMountWeightTrend(s as "burn_in", n as number, p as "provisional")))
      .toEqual([true, true, true, false, false, false, true]);
  });
});
