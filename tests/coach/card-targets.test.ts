// @vitest-environment jsdom
// A coach card's target writes and their Undo touch only what the card itself wrote.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogWeight, undoLogWeight } from "@/lib/coach/apply-body";
import { applySetTargets, applyUpdateProfile, undoSettingsAction } from "@/lib/coach/apply-profile";
import type { ApplyResult } from "@/lib/coach/apply-shared";
import { leadOn } from "@/lib/coach/undone-weights";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns } from "@/lib/health/weigh-in-client";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { __resetStoreCache, defaultStore, getDay, loadStore, saveStore } from "@/lib/store";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { drainPendingTargetRevisions, readPendingTargetRevisions, replacedBy, settingsWithTargetRevision } from "@/lib/targets/client";
import type { Settings, TargetRevision } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { stubLocalStorage } from "./_w4c1_helpers";

const TODAY = "2026-10-20", OTHER_USER = "22222222-2222-4222-8222-222222222222", DAYS = [1, 3, 4, 5];
const PROFILE = { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 58, activityLevel: "moderate", goal: "maintain", trainingWeekdays: DAYS } as const;
let revisions: TargetRevision[] = [];
const add = (rev: Omit<TargetRevision, "id" | "revision">) => {
  const n = revisions.length + 1, full = { ...rev, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, revision: n } as TargetRevision;
  revisions = [...revisions, full];
  return full;
};
/** The server derives each revision itself, and writes a new row for a restore. */
const server = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!String(input).startsWith("/api/targets")) return init?.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ kg: 58, sampleId: "s" });
  const body = JSON.parse(String(init?.body));
  if (body.operation === "restore") return Response.json({ revision: add({ ...revisions.find((r) => r.id === body.revisionId)!, effectiveFrom: body.effectiveFrom }) });
  return Response.json({ revision: add(deriveTargetRevision({ settings: { ...defaultStore().settings, ...body.settings, trainingWeekdays: body.trainingWeekdays },
    latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom, trainingWeekdays: body.trainingWeekdays, source: body.source })) });
}) as typeof fetch;
const offline = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;

const card = { actionId: "a", flagged: [] }, now = new Date(`${TODAY}T12:00:00`), ctx = { tz: "UTC", now };
/** The token as the chat keeps it (JSON). */
const token = async <K extends string>(kind: K, done: Promise<ApplyResult>) => {
  const res = await done;
  if (res.status !== "applied" || res.token.kind !== kind) throw new Error(JSON.stringify(res));
  return JSON.parse(JSON.stringify(res.token)) as Extract<typeof res.token, { kind: K }>;
};
const kcal = (n: number, dayType: "training" | "rest" = "training") => token("set_targets", applySetTargets({ ...card, kind: "set_targets", dayType, kcal: n }, ctx));
const weigh = (kg: number, date = TODAY) => token("log_weight", applyLogWeight({ ...card, kind: "log_weight", kg, date }, ctx));
const held = () => ({ phone: loadStore().settings.trainingKcal, server: revisions.at(-1)!.pins.trainingKcal, activity: loadStore().settings.activityLevel });

beforeEach(async () => {
  await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  stubLocalStorage(); __resetStoreCache(); __resetWeighInDrain();
  vi.stubGlobal("fetch", server);
  vi.useFakeTimers({ toFake: ["Date"], now });
  const settings = { ...defaultStore().settings, ...PROFILE, trainingWeekdays: [...DAYS] } as Settings;
  revisions = [];
  saveStore({ ...defaultStore(), settings: { ...settings, activeTargetProfile: add(deriveTargetRevision({ settings, latestWeighInKg: null, today: "2026-10-01", trainingWeekdays: DAYS })) } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** A server that checks `expectedActiveId` and keeps one revision per request id, as the real route does. */
const strict = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), inForce = () => revisions.at(-1)!;
  if (url.startsWith("/api/targets") && !init?.body) return Response.json({ status: "ready", target: { revision: inForce() } });
  if (!url.startsWith("/api/targets")) return server(input, init);
  const body = JSON.parse(String(init!.body));
  if (body.operation === "restore") return server(input, init);
  posts.push(body);
  const had = byRequest.get(body.requestId);
  if (had) return Response.json({ revision: had });
  const own = inForce().source !== "derived" || inForce().inputs!.formulaName !== "profile-energy-v1";
  if (body.expectedActiveId !== undefined && (own || body.expectedActiveId !== inForce().id)) return Response.json({ error: "target_changed", revision: inForce() }, { status: 409 });
  const made = await (await server(input, init)).json() as { revision: TargetRevision };
  byRequest.set(body.requestId, made.revision);
  return Response.json(made);
}) as typeof fetch;
let posts: { requestId: string }[] = [];
const byRequest = new Map<string, TargetRevision>();
/** Another phone changes the targets; this phone does not pull them. */
const elsewhere = (change: Partial<TargetRevision>) => add({ ...revisions.at(-1)!, ...change });
const proposal = () => ({ source: "proposal" as const, training: { ...revisions.at(-1)!.training, kcal: 2500 } });
const active = () => elsewhere({ inputs: { ...revisions.at(-1)!.inputs!, activity: "active" } });
const lbOf = (date = TODAY) => getDay(date)?.weightLb;
const latest = () => revisions.at(-1)!;
beforeEach(() => { posts = []; byRequest.clear(); vi.stubGlobal("fetch", strict); });

describe("Undo puts back only the target that its card replaced", () => {
  it("returns to the newer target of another phone, not to the cached one", async () => {
    const newer = active();
    const weighed = await weigh(60);
    await undoLogWeight(weighed, ctx);
    expect(latest().inputs!.activity).toBe(newer.inputs!.activity);
  });

  it.each(["sent at once", "waited"] as const)("keeps a target set by hand through a weigh-in and its Undo (%s)", async (when) => {
    await kcal(2300);
    const own = latest(), written = revisions.length;
    if (when === "waited") vi.stubGlobal("fetch", offline);
    const res = await applyLogWeight({ ...card, kind: "log_weight", kg: 60, date: TODAY }, ctx);
    expect(res).toMatchObject({ status: "applied", notices: [expect.stringContaining("Your own target was kept")] });
    const weighed = await token("log_weight", Promise.resolve(res));
    vi.stubGlobal("fetch", strict);
    await online();
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length, latest().id, loadStore().settings.activeTargetProfile?.id]).toEqual([undefined, written, own.id, own.id]);
  });

  it.each(["sent at once", "waited"] as const)("restores nothing over a hand-set target that an earlier Undo left a link for (%s)", async (when) => {
    const first = latest();
    const own = elsewhere({ source: "manual", inputs: { ...first.inputs!, weightKg: 60, weightSource: "weigh-in" } });
    pull(own);
    await leadOn(accountHandle(), { [own.id!]: { before: first.id!, lb: 1 } });
    await weigh(61);
    if (when === "waited") vi.stubGlobal("fetch", offline);
    const second = await weigh(60), written = revisions.length;
    vi.stubGlobal("fetch", strict);
    await undoLogWeight(second, ctx);
    await online();
    expect([revisions.length, latest().id, loadStore().settings.activeTargetProfile?.id]).toEqual([written, own.id, own.id]);
    expect(await readPendingTargetRevisions(accountHandle())).toEqual([]);
  });

  it("restores nothing over a hand-set target when a same-weight weigh-in is undone", async () => {
    const first = latest();
    const own = elsewhere({ source: "manual", inputs: { ...first.inputs!, weightKg: 60, weightSource: "weigh-in" } });
    pull(own);
    await leadOn(accountHandle(), { [own.id!]: { before: first.id!, lb: 1 } });
    await weigh(60);
    // The same weight again writes no target, so the card carries nothing about the one in force.
    const second = await weigh(60), written = revisions.length;
    await undoLogWeight(second, ctx);
    expect([revisions.length, latest().id, loadStore().settings.activeTargetProfile?.id]).toEqual([written, own.id, own.id]);
  });

  it("takes back the weight alone when the card wrote no target", async () => {
    const approved = elsewhere(proposal());
    const weighed = await weigh(60), written = revisions.length;
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length, latest().id]).toEqual([undefined, written, approved.id]);
  });

  it("returns to the newer target when the weigh-in waited offline", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    const newer = active();
    vi.stubGlobal("fetch", strict);
    await online();
    await undoLogWeight(weighed, ctx);
    expect(latest().inputs!.activity).toBe(newer.inputs!.activity);
  });

  it("leaves the newer target alone when the Undo comes before the waiting targets were sent", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    active();
    const written = revisions.length;
    vi.stubGlobal("fetch", strict);
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("puts back the targets of a first weigh-in that were made only at a later sync", async () => {
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, activeTargetProfile: null, targetHistory: [] } });
    revisions = [];
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (!String(input).startsWith("/api/targets") || body.operation !== "derive") return server(input, init);
      const make = async (b: object) => ((await (await server(input, { ...init, body: JSON.stringify(b) })).json()) as { revision: TargetRevision }).revision;
      const predecessor = await make(body.predecessor);
      return Response.json({ predecessor, revision: await make(body) });
    }) as typeof fetch);
    await online();
    expect(latest().inputs!.weightKg).toBeCloseTo(60, 1);
    await undoLogWeight(weighed, ctx);
    expect(latest().inputs!.weightKg).toBeCloseTo(58, 1);
  });

  it("leaves the targets alone when they cannot be read before the waiting ones were sent", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    active();
    const written = revisions.length;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith("/api/targets") && !init?.body ? Response.json({}, { status: 429 }) : strict(input, init)) as typeof fetch);
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("leaves an unseen target alone when the read fails, also after the phone pulled a newer one", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    pull(elsewhere({ source: "derived" }));
    active();
    const written = revisions.length;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith("/api/targets") && !init?.body ? Response.json({}, { status: 429 }) : strict(input, init)) as typeof fetch);
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("leaves the newer target alone when the waiting weigh-in was refused for good", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    active();
    const written = revisions.length;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith("/api/targets") && init?.body
        ? Response.json({ error: "below_floor", floor: "fat", dayType: "rest", minimum: 40, message: "Too low." }, { status: 422 })
        : strict(input, init)) as typeof fetch);
    await online();
    vi.stubGlobal("fetch", strict);
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("restores nothing over an own target that the app cannot read", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60), written = revisions.length;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (!String(input).startsWith("/api/targets") || body.operation === "restore") return strict(input, init);
      return init?.body ? Response.json({ error: "own_target", message: "Your own target was kept." }, { status: 409 })
        : Response.json({ status: "ready", target: { id: "t2", revision: null } });
    }) as typeof fetch);
    await online();
    // The next pull clears a target that this phone cannot read.
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, activeTargetProfile: null } });
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("does not restore past a newer target that already had this weight", async () => {
    const newer = elsewhere({ inputs: { ...latest().inputs!, activity: "active", weightKg: 60 } });
    const weighed = await weigh(60), written = revisions.length;
    expect(written).toBeGreaterThan(newer.revision);
    await undoLogWeight(weighed, ctx);
    expect([lbOf(), revisions.length]).toEqual([undefined, written]);
  });

  it("restores nothing when the waiting targets are sent during the Undo, and says so", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    elsewhere({ inputs: { ...latest().inputs!, weightKg: 65 } });
    let drained = false;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE" && !drained) { drained = true; await drainPendingTargetRevisions(accountHandle()); }
      return strict(input, init);
    }) as typeof fetch);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your weight was taken back.");
    expect([lbOf(), latest().revision]).toEqual([undefined, 3]);
    await undoLogWeight(weighed, ctx);
    expect(latest().inputs!.weightKg).toBe(65);
  });

  it("keeps a macro split set by hand after a card saved before it kept what it wrote", async () => {
    const manual = (fat: number) => ({ source: "manual" as const, inputs: { ...latest().inputs!, formulaName: "manual-macro-v1" }, training: { ...latest().training, fat } });
    pull(elsewhere(manual(50)));
    const { choices: _c, targets: _t, made: _m, ...old } = await weigh(60);
    void _c; void _t; void _m;
    pull(elsewhere(manual(99)));
    await undoLogWeight(old, ctx).catch(() => {});
    expect(latest().training.fat).toBe(99);
  });

  it("keeps a target set by hand while the Undo waits on the network", async () => {
    const weighed = await weigh(60);
    let tapped = false;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE" && !tapped) { tapped = true; await kcal(2300); }
      return strict(input, init);
    }) as typeof fetch);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your weight was taken back.");
    expect([lbOf(), held().phone, held().server]).toEqual([undefined, 2300, 2300]);
  });

  it("keeps a target set by hand after a card saved before it kept what it wrote", async () => {
    const { choices: _c, targets: _t, made: _m, ...old } = await weigh(60);
    void _c; void _t; void _m;
    await kcal(2300);
    await expect(undoLogWeight(old, ctx)).rejects.toThrow("Your weight was taken back.");
    expect([lbOf(), held().phone, held().server]).toEqual([undefined, 2300, 2300]);
  });

  it("writes no weight back on a day that has none any more", async () => {
    const first = await weigh(60), second = await weigh(60);
    await undoLogWeight(first, ctx);
    await expect(undoLogWeight(second, ctx)).rejects.toThrow("Your weight has changed since");
    expect(lbOf()).toBeUndefined();
  });

  it("keeps what one account sent for itself, across a switch and back", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    const newer = active();
    vi.stubGlobal("fetch", strict);
    await online();
    await resume(OTHER_USER);
    expect(await replacedBy(accountHandle(), (weighed as { targetRequestId?: string }).targetRequestId!)).toBeUndefined();
    await resume();
    expect(await replacedBy(accountHandle(), (weighed as { targetRequestId?: string }).targetRequestId!)).toBe(newer.id);
  });
});

describe("a waiting weigh-in and a cached proposal", () => {
  it("asks the server before it counts the weigh-in as done", async () => {
    vi.stubGlobal("fetch", offline);
    await weigh(60);
    pull(elsewhere(proposal()));
    const replaced = elsewhere({ source: "derived" });
    await drainPendingTargetRevisions(accountHandle());
    expect(await readPendingTargetRevisions(accountHandle())).toHaveLength(1);
    vi.stubGlobal("fetch", strict);
    await online();
    expect(latest().revision).toBeGreaterThan(replaced.revision);
    expect(latest().inputs!.weightKg).toBeCloseTo(60, 1);
  });

  it("writes nothing when the server confirms the proposal", async () => {
    vi.stubGlobal("fetch", offline);
    await weigh(60);
    pull(elsewhere(proposal()));
    const written = revisions.length;
    vi.stubGlobal("fetch", strict);
    await online();
    expect([revisions.length, (await readPendingTargetRevisions(accountHandle())).length]).toEqual([written, 0]);
  });
});

describe("the adults-only refusal", () => {
  it("is final: it is said once and not sent again", async () => {
    let calls = 0;
    const minor = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("/api/targets")) return server(input, init);
      calls += 1;
      return Response.json({ error: "adult_only", message: "Targets are for adults." }, { status: 422 });
    }) as typeof fetch;
    vi.stubGlobal("fetch", offline);
    await weigh(60);
    vi.stubGlobal("fetch", minor);
    await online(); await online();
    expect(calls).toBe(1);
    const res = await applyLogWeight({ ...card, kind: "log_weight", kg: 61, date: TODAY }, ctx);
    expect(res).toMatchObject({ message: "Weight saved. Your targets were not changed: Targets are for adults." });
    expect(await readPendingTargetRevisions(accountHandle())).toEqual([]);
  });
});

describe("a refused save from Settings", () => {
  it("leaves the earlier waiting weigh-in in the queue", async () => {
    vi.stubGlobal("fetch", offline);
    await weigh(60);
    vi.stubGlobal("fetch", (async () => Response.json({ error: "adult_only", message: "Targets are for adults." }, { status: 422 })) as typeof fetch);
    await expect(kcal(2300)).rejects.toThrow("Targets are for adults.");
    expect(await readPendingTargetRevisions(accountHandle())).toHaveLength(1);
  });
});

describe("a coach profile card", () => {
  it("leaves a pace chosen while it was being saved", async () => {
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, goal: "lose_fat", goalRateBpWeek: -50 } });
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await strict(input, init);
      saveStore({ ...loadStore(), settings: { ...loadStore().settings, goal: "lose_fat", goalRateBpWeek: -25 } });
      return res;
    }) as typeof fetch);
    const done = await token("update_profile", applyUpdateProfile({ ...card, kind: "update_profile", goal: "lose_fat" }, ctx));
    expect(loadStore().settings.goalRateBpWeek).toBe(-25);
    vi.stubGlobal("fetch", strict);
    await undoSettingsAction(done, ctx);
    expect(loadStore().settings.goalRateBpWeek).toBe(-25);
  });

  it("asks for the same revision on Try again", async () => {
    const run = () => applyUpdateProfile({ actionId: "card-7", flagged: [], kind: "update_profile", activityLevel: "active" }, ctx);
    const written = revisions.length;
    let lost = false;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await strict(input, init);
      if (!lost && init?.body && String(input).startsWith("/api/targets")) { lost = true; throw new TypeError("fetch failed"); }
      return res;
    }) as typeof fetch);
    await expect(run()).rejects.toThrow();
    await run();
    expect([posts.length, posts[1].requestId, revisions.length]).toEqual([2, posts[0].requestId, written + 1]);
  });

  it("asks for the same revision on Try again after the phone's own write of a target failed", async () => {
    const run = () => applySetTargets({ actionId: "card-8", flagged: [], kind: "set_targets", dayType: "training", kcal: 2100 }, ctx);
    const written = revisions.length;
    let lost = false;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await strict(input, init);
      if (!lost && init?.body && String(input).startsWith("/api/targets")) { lost = true; throw new TypeError("fetch failed"); }
      return res;
    }) as typeof fetch);
    await expect(run()).rejects.toThrow();
    await run();
    expect([posts.length, posts[1].requestId, revisions.length]).toEqual([2, posts[0].requestId, written + 1]);
  });

  it("asks anew for each save from Settings, which has no card of its own", async () => {
    const run = () => applyUpdateProfile({ actionId: "settings", flagged: [], kind: "update_profile", activityLevel: "active" }, ctx);
    await run(); await run();
    expect(posts[1].requestId).not.toBe(posts[0].requestId);
  });
});

/** The sync brings a target revision that the phone did not have. */
const pull = (rev: TargetRevision) => saveStore({ ...loadStore(), settings: settingsWithTargetRevision(loadStore().settings, rev) });
/** The phone is back online: what waits is sent, the weight first. */
async function online() {
  const h = accountHandle();
  await drainWeighIns(h, { tz: "UTC" }); await drainPendingTargetRevisions(h);
}

/** Opens the app again as `userId`: a new account handle, the same storage. */
async function resume(userId = TEST_USER) {
  await closeAllAccountDbs(); unbindAccount(); __resetStoreCache();
  return bindAccount(userId);
}
