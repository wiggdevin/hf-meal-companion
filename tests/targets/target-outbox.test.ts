// Target revision retry outbox, lost-answer switching, typed 422 refusals, estimator-client guards,
// caches, fetchTargets envelope, proposal refusals, trend mount gate, and pull-only sync entities.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultStore, __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { DB_VERSION, putMeta } from "@/lib/sync/idb";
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
  it("keeps a newer formula target's days and activity when a waiting weigh-in is sent", async () => {
    const apply = (revision: unknown, trainingWeekdays: number[], today = "2026-09-19") => saveStore({ ...loadStore(),
      settings: settingsWithTargetRevision({ ...loadStore().settings, trainingWeekdays }, revision as TargetRevision, today) }, { silent: true });
    const other = (id: string, revision: number, activity: "light" | "active", trainingWeekdays: number[], effectiveFrom: string) => sampleRevision({
      id, revision, effectiveFrom, inputs: { ...REV.inputs, activity, trainingWeekdays } });
    const sent = (f: ReturnType<typeof jRes>) => JSON.parse(String(f.mock.calls[0][1]?.body));
    apply(REV, WEEKDAYS); await q60();
    const [queued] = await readQ(h);
    // Nothing newer: sent as it was made.
    await drain(h, { fetchImpl: down() });
    const same = down(); await drain(h, { fetchImpl: same });
    expect(sent(same)).toEqual({ ...queued.body, expectedActiveId: REV.id });
    // Another account's target, opened in between, changes nothing.
    unbindAccount(); bindAccount(UID_B);
    saveStore({ ...defaultStore(), settings: completeSettings({ trainingWeekdays: [0] }) }, { silent: true });
    apply(other(REV_1, 9, "active", [0], "2026-09-19"), [0]);
    const a = backToA();
    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true });
    apply(REV, WEEKDAYS);
    // Another phone changed the target on the next day only: the weigh-in's own day keeps its target.
    apply(other(REV_1, 4, "active", [0], "2026-09-20"), [0], "2026-09-20");
    const nextDay = down(); await drain(a, { fetchImpl: nextDay });
    expect(sent(nextDay)).toEqual({ ...queued.body, expectedActiveId: REV.id });
    // It also set another activity and other days on the weigh-in's own day.
    apply(other(REV_2, 3, "light", [1, 2, 3], "2026-09-19"), [0], "2026-09-20");
    const retry = jRes({ revision: sampleRevision({ id: UUID, revision: 4 }) });
    await expect(drain(a, { fetchImpl: retry })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(sent(retry)).toMatchObject({ requestId: queued.requestId, effectiveFrom: "2026-09-19", latestWeighInKg: 60,
      source: "derived", trainingWeekdays: [1, 2, 3], settings: { activityLevel: "light" } });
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

describe("a weigh-in and a target that was changed elsewhere", () => {
  const apply = (revision: unknown, today = "2026-09-19") => saveStore({ ...loadStore(),
    settings: settingsWithTargetRevision(loadStore().settings, revision as TargetRevision, today) }, { silent: true });
  // Set on another phone: other days, another goal and another activity.
  const NEWER = sampleRevision({ id: REV_1, revision: 5,
    inputs: { ...REV.inputs, weightKg: 64, trainingWeekdays: [1, 2], activity: "light", goal: "lose_fat", goalRateBpWeek: -25 } });
  const APPROVED = sampleRevision({ id: REV_1, revision: 5, source: "proposal", inputs: { ...REV.inputs, formulaName: "adaptive-tdee-v1" } });
  const OWN_GRAMS = sampleRevision({ id: REV_1, revision: 5, source: "manual", inputs: { ...REV.inputs, formulaName: "manual-macro-v1" } });
  const JOINED = { source: "derived", latestWeighInKg: 60, effectiveFrom: "2026-09-19", trainingWeekdays: [1, 2], expectedActiveId: REV_1,
    settings: expect.objectContaining({ activityLevel: "light", goal: "lose_fat", goalRateBpWeek: -25, trainingKcal: null, restKcal: null, proteinG: null }) };
  /** Answers as the route does: it writes only over the target the phone names. */
  const server = (active: { id: string }) => vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { expectedActiveId?: string | null };
    return body.expectedActiveId === undefined || body.expectedActiveId === active.id
      ? Response.json({ revision: sampleRevision({ id: REV_2, revision: 6 }) })
      : Response.json({ error: "target_changed", revision: active }, { status: 409 });
  });
  const bodies = (f: ReturnType<typeof server>) => f.mock.calls.map((c) => JSON.parse(String(c[1]?.body)));
  beforeEach(() => apply(REV));

  it("joins a target that has not arrived on this phone, when it waited and when it is sent at once", async () => {
    await q60();
    const [queued] = await readQ(h);
    const waited = server(NEWER);
    await expect(drain(h, { fetchImpl: waited })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(waited)).toEqual([{ ...queued.body, expectedActiveId: REV.id }, expect.objectContaining({ ...JOINED, requestId: queued.requestId })]);
    expect(loadStore().settings.activeTargetProfile).toMatchObject({ id: REV_2 });

    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true }); apply(REV);
    const now = server(NEWER);
    await expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: now })).resolves.toMatchObject({ revision: { id: REV_2 } });
    expect(bodies(now)[1]).toMatchObject(JOINED);
    expect(await readQ(h)).toEqual([]);
  });
  it("joins the newer target when the app version that queued it did not store its basis", async () => {
    await q60();
    const [{ ownerId, requestId, body }] = await readQ(h);
    const old = () => putMeta(h, "pending_target_revisions", [{ ownerId, requestId, body }]);
    // No newer weight in the target: the person changed the target itself, so it goes out as it is.
    await old();
    const same = server(REV); await drain(h, { fetchImpl: same });
    expect(bodies(same)).toEqual([body]);
    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true }); apply(NEWER); await old();
    const retry = server(NEWER);
    await expect(drain(h, { fetchImpl: retry })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(retry)).toEqual([expect.objectContaining(JOINED)]);
  });
  it("keeps an own target at the same weight when the app version that queued the weigh-in stored no basis", async () => {
    const own = sampleRevision({ id: REV_1, revision: 5, source: "proposal", inputs: { ...REV.inputs, weightKg: 60, formulaName: "adaptive-tdee-v1" } });
    await q60();
    const [{ ownerId, requestId, body }] = await readQ(h);
    await putMeta(h, "pending_target_revisions", [{ ownerId, requestId, body }]);
    apply(own);
    unbindAccount();
    const none = server(own);
    await expect(drain(bindAccount(UID_B), { fetchImpl: none })).resolves.toEqual({ posted: 0, pending: 0 });
    expect(none).not.toHaveBeenCalled();
    const a = backToA();
    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true }); apply(own);
    const sent = server(own);
    await expect(drain(a, { fetchImpl: sent })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(sent)).toEqual([{ ...body, expectedActiveId: null }]);
    expect(loadStore().settings.activeTargetProfile).toMatchObject({ id: REV_1 });
  });
  it("ends a waiting weigh-in, and leaves the phone's target, when the server refuses without sending one", async () => {
    await q60();
    const before = loadStore().settings;
    const refused = jRes({ error: "own_target", message: "Kept." }, 409);
    await expect(drain(h, { fetchImpl: refused })).resolves.toEqual({ posted: 0, pending: 0 });
    expect([refused.mock.calls.length, loadStore().settings]).toEqual([1, before]);
  });
  it("joins the newer target, with no first target to undo to, when it was made with none in force", async () => {
    const first = async () => {
      saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true });
      await expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: down(), predecessor: { operation: "derive", input: { ...inp(60), latestWeighInKg: null } } }))
        .rejects.toBeInstanceOf(TargetRevisionQueuedError);
      return (await readQ(h))[0];
    };
    const waiting = await first();
    expect([waiting.basis, waiting.body.predecessor?.latestWeighInKg]).toEqual([null, null]);
    const told = server(NEWER);
    await expect(drain(h, { fetchImpl: told })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(told)).toEqual([{ ...waiting.body, expectedActiveId: null }, expect.objectContaining(JOINED)]);
    expect(bodies(told)[1]).not.toHaveProperty("predecessor");

    await first(); apply(NEWER);
    const known = server(NEWER);
    await expect(drain(h, { fetchImpl: known })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(known)).toEqual([expect.objectContaining(JOINED)]);
    expect(bodies(known)[0]).not.toHaveProperty("predecessor");
  });
  it("joins the newer target on a phone that has lost its profile", async () => {
    await q60();
    saveStore(defaultStore(), { silent: true }); apply(NEWER);
    const sent = server(NEWER);
    await expect(drain(h, { fetchImpl: sent })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(sent)).toEqual([expect.objectContaining({ ...JOINED, settings: expect.objectContaining({ goal: "lose_fat", proteinG: null, heightCm: 165 }) })]);
  });
  it("sends the person's own change of the target as it was made, also when the app closed before the answer", async () => {
    const own = { ...inp(60), settings: completeSettings({ goal: "gain_muscle", proteinG: 140 }) };
    let entry: Awaited<ReturnType<typeof readQ>>[number] | undefined;
    const closing = vi.fn<typeof fetch>(async () => { [entry] = await readQ(h); throw new Error("closed"); });
    await expect(persistSet(own, { fetchImpl: closing })).rejects.toThrow("closed");
    expect(entry).toMatchObject({ direct: true });
    apply(NEWER);
    // The version before this one stored no `direct`. A change made with no weigh-in on the phone is still known by that.
    const { direct: _direct, ...unmarked } = { ...entry!, body: { ...entry!.body, latestWeighInKg: null } };
    void _direct;
    for (const waiting of [entry!, unmarked]) {
      await putMeta(h, "pending_target_revisions", [waiting]);
      const sent = server(NEWER);
      await expect(drain(h, { fetchImpl: sent })).resolves.toEqual({ posted: 1, pending: 0 });
      expect(bodies(sent)).toEqual([waiting.body]);
    }
  });
  it("leaves a weigh-in from before the kept targets as it was made", async () => {
    await q60();
    const [queued] = await readQ(h);
    const later = { ...NEWER, effectiveFrom: "2026-10-01" } as TargetRevision;
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, activeTargetProfile: later, targetHistory: [later],
      targetHistorySince: "2026-09-01" } }, { silent: true });
    const sent = server(REV);
    await expect(drain(h, { fetchImpl: sent })).resolves.toEqual({ posted: 1, pending: 0 });
    expect(bodies(sent)).toEqual([{ ...queued.body, expectedActiveId: REV.id }]);
  });
  const PINNED = sampleRevision({ id: REV_1, revision: 5, source: "manual", pins: { trainingKcal: 2300, restKcal: null, proteinG: null } });
  it.each([["an approved target", APPROVED], ["own grams", OWN_GRAMS], ["a training-day pin", PINNED]])("keeps %s", async (_name, kept) => {
    await q60();
    const told = server(kept);
    await expect(drain(h, { fetchImpl: told })).resolves.toEqual({ posted: 1, pending: 0 });
    expect([told.mock.calls.length, loadStore().settings.activeTargetProfile]).toEqual([1, expect.objectContaining({ id: REV_1 })]);

    saveStore({ ...defaultStore(), settings: completeSettings() }, { silent: true }); apply(REV);
    await q60(); apply(kept);
    const known = server(kept);
    await expect(drain(h, { fetchImpl: known })).resolves.toEqual({ posted: 1, pending: 0 });
    // This phone's copy may be replaced already, so the server is asked once, on the old target, and writes nothing.
    expect([known.mock.calls.length, bodies(known)[0]]).toEqual([1, expect.objectContaining({ expectedActiveId: REV.id })]);
    expect(loadStore().settings.activeTargetProfile).toMatchObject({ id: REV_1 });
  });
  it.each(["sent at once", "waited"] as const)("a corrected weigh-in stays when the first one is answered late (%s)", async (first) => {
    const corrected = sampleRevision({ id: REV_2, revision: 6, inputs: { ...REV.inputs, weightKg: 60 } });
    let answer!: () => void;
    const late = vi.fn<typeof fetch>(() => new Promise((resolve) => {
      answer = () => resolve(Response.json({ error: "target_changed", revision: corrected }, { status: 409 }));
    }));
    let old: Promise<unknown>;
    if (first === "waited") {
      await expect(persistSet(inp(61), { queueOnFailure: true, fetchImpl: down() })).rejects.toBeInstanceOf(TargetRevisionQueuedError);
      old = drain(h, { fetchImpl: late });
    } else {
      old = persistSet(inp(61), { queueOnFailure: true, fetchImpl: late });
    }
    const settled = Promise.allSettled([old]);
    await vi.waitFor(() => expect(late).toHaveBeenCalledTimes(1));
    // Corrected without signal: only the corrected weigh-in waits, and the late answer does not put the first one back.
    await q60();
    const [waiting] = await readQ(h);
    answer();
    const [result] = await settled;
    expect(result).toMatchObject(first === "waited" ? { value: { posted: 0, pending: 1 } } : { reason: expect.any(TargetRevisionQueuedError) });
    expect(late).toHaveBeenCalledTimes(1);
    expect(await readQ(h)).toEqual([waiting]);
    expect(waiting.body.latestWeighInKg).toBe(60);
    expect(loadStore().settings.activeTargetProfile).toMatchObject({ id: REV.id });
  });
  it("a corrected weigh-in stays when it was sent before the first one is answered", async () => {
    const corrected = sampleRevision({ id: REV_2, revision: 6, inputs: { ...REV.inputs, weightKg: 60 } });
    let answer!: () => void;
    const late = vi.fn<typeof fetch>(() => new Promise((resolve) => {
      answer = () => resolve(Response.json({ error: "target_changed", revision: corrected }, { status: 409 }));
    }));
    const settled = Promise.allSettled([persistSet(inp(61), { queueOnFailure: true, fetchImpl: late })]);
    await vi.waitFor(() => expect(late).toHaveBeenCalledTimes(1));
    await expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: server(REV) })).resolves.toMatchObject({ revision: { id: REV_2 } });
    answer();
    expect((await settled)[0]).toMatchObject({ reason: expect.any(TargetRevisionQueuedError) });
    expect(late).toHaveBeenCalledTimes(1);
    expect(await readQ(h)).toEqual([]);
  });
  it("still joins the newer target when the phone cannot store the weigh-in", async () => {
    vi.stubGlobal("indexedDB", { open: () => { throw new Error("no storage"); } });
    const told = server(NEWER);
    await expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: told })).resolves.toMatchObject({ revision: { id: REV_2 } });
    expect(bodies(told)[1]).toMatchObject(JOINED);
  });
  it("waits for the next sync when the target keeps changing", async () => {
    let id = 0;
    const moving = vi.fn<typeof fetch>(async () => Response.json({ error: "target_changed",
      revision: { ...NEWER, id: `00000000-0000-4000-8000-0000000001${String(id += 1).padStart(2, "0")}` } }, { status: 409 }));
    await expect(persistSet(inp(60), { queueOnFailure: true, fetchImpl: moving })).rejects.toBeInstanceOf(TargetRevisionQueuedError);
    await expect(drain(h, { fetchImpl: moving })).resolves.toEqual({ posted: 0, pending: 1 });
    expect(moving).toHaveBeenCalledTimes(6);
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
