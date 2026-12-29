// @vitest-environment jsdom
// JG-024: Undo of an older profile, target or weigh-in card keeps the targets the person set after it.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogWeight, undoLogWeight } from "@/lib/coach/apply-body";
import { applySetTargets, applyUpdateProfile, undoSettingsAction } from "@/lib/coach/apply-profile";
import type { ApplyResult } from "@/lib/coach/apply-shared";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns } from "@/lib/health/weigh-in-client";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { __resetStoreCache, defaultStore, getDay, loadStore, saveStore } from "@/lib/store";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { drainPendingTargetRevisions, settingsWithTargetRevision } from "@/lib/targets/client";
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
  if (!init?.body) return Response.json({ status: "ready", target: { revision: revisions.at(-1) } });
  const body = JSON.parse(String(init?.body));
  if (body.operation === "restore") return Response.json({ revision: add({ ...revisions.find((r) => r.id === body.revisionId)!, effectiveFrom: body.effectiveFrom }) });
  return Response.json({ revision: add(deriveTargetRevision({ settings: { ...defaultStore().settings, ...body.settings, trainingWeekdays: body.trainingWeekdays },
    latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom, trainingWeekdays: body.trainingWeekdays, source: body.source })) });
}) as typeof fetch;
/** The server writes the restore, and the phone never hears it. */
const lost = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const answer = await server(input, init);
  if (String(init?.body).includes('"restore"')) throw new TypeError("fetch failed");
  return answer;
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
const profile = (fields: { activityLevel?: "light" | "active"; weightUnit?: "kg" | "lb" }) =>
  token("update_profile", applyUpdateProfile({ ...card, kind: "update_profile", ...fields }, ctx));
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

describe("Undo of an older card", () => {
  it("keeps the target set after a target card", async () => {
    const first = await kcal(2600);
    await kcal(2200);
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow("Your targets have changed since, so Undo left them alone.");
    expect(held()).toMatchObject({ phone: 2200, server: 2200 });
  });

  it("keeps the profile and the target set after a profile card", async () => {
    const first = await profile({ activityLevel: "active" });
    await profile({ activityLevel: "light" });
    await kcal(2200);
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow("Your profile or targets have changed since, so Undo left them alone.");
    expect(held()).toEqual({ phone: 2200, server: 2200, activity: "light" });
  });

  it("keeps a unit chosen after a unit card", async () => {
    const first = await profile({ weightUnit: "kg" });
    await profile({ weightUnit: "lb" });
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow("changed since");
    expect(loadStore().settings.weightUnit).toBe("lb");
  });

  it("keeps the target set after a weigh-in that changed the targets, and the weight with it", async () => {
    const weighed = await weigh(60);
    await kcal(2300);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your targets have changed since, so Undo left this weight alone.");
    expect(held()).toMatchObject({ phone: 2300, server: 2300 });
    expect(getDay(TODAY)?.weightLb).toBeCloseTo(132.28, 1);
  });

  it("keeps the target set after a weigh-in that was logged offline and sent later", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", server);
    await online();
    expect(revisions.at(-1)!.inputs.weightKg).toBeCloseTo(60, 1);
    await profile({ activityLevel: "active" });
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your targets have changed since");
    expect([held().activity, revisions.at(-1)!.inputs.activity]).toEqual(["active", "active"]);
  });

  it.each([["before", false], ["after", true]])("undoes a weigh-in that was logged offline, %s it was sent", async (_when, sent) => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", server);
    if (sent) await online();
    await undoLogWeight(weighed, ctx);
    await online();
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it.each([62, 60.04])("takes back only the weight when a later day has another one (%s kg)", async (kg) => {
    const first = await weigh(60, "2026-10-19");
    await weigh(kg);
    const written = revisions.length;
    await undoLogWeight(first, ctx);
    expect([getDay("2026-10-19")?.weightLb, revisions.length]).toEqual([undefined, written]);
    expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(kg, 2);
  });

  it.each([["sent", false, false], ["logged offline", true, false], ["logged offline and sent later", true, true]])("leaves no targets of a removed weight when two days had the same one, %s", async (_how, waits, sent) => {
    if (waits) vi.stubGlobal("fetch", offline);
    const first = await weigh(60, "2026-10-19"), second = await weigh(60);
    vi.stubGlobal("fetch", server);
    if (sent) await online();
    await undoLogWeight(first, ctx); await undoLogWeight(second, ctx); await online();
    expect([getDay("2026-10-19")?.weightLb, getDay(TODAY)?.weightLb]).toEqual([undefined, undefined]);
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("keeps the targets of a later day that was corrected to the same weight", async () => {
    const first = await weigh(60, "2026-10-19");
    await weigh(62); await weigh(60);
    const written = revisions.length;
    await undoLogWeight(first, ctx);
    expect([getDay("2026-10-19")?.weightLb, revisions.length]).toEqual([undefined, written]);
  });

  it.each([["", false], [" and then recomputed them by itself", true]])("puts the targets back when the server refused the ones of the later weight%s", async (_then, recomputed) => {
    const first = await weigh(60, "2026-10-19");
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).startsWith("/api/targets")
      ? Response.json({ error: "below_floor", floor: "kcal", dayType: "rest", minimum: 1500, message: "Too low." }, { status: 422 }) : server(input, init))) as typeof fetch);
    await weigh(62);
    vi.stubGlobal("fetch", server);
    expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(60, 2);
    if (recomputed) pull(add({ ...revisions.at(-1)!, training: { ...revisions.at(-1)!.training, kcal: revisions.at(-1)!.training.kcal - 5 } }));
    await undoLogWeight(first, ctx);
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("puts the targets back for a card saved before it kept what it wrote, also with a later weight", async () => {
    const { choices: _c, targets: _t, made: _m, ...first } = await weigh(60, "2026-10-19");
    void _c; void _t; void _m;
    await weigh(62);
    await undoLogWeight(first, ctx);
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it.each([["before", true], ["after", false]])("undoes a weigh-in when the server recomputed the targets by itself %s it was sent", async (_when, waits) => {
    if (waits) vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60), { id: _id, revision: _n, ...made } = revisions.at(-1)!;
    void _id; void _n;
    vi.stubGlobal("fetch", server);
    pull(add({ ...made, training: { ...made.training, kcal: made.training.kcal - 5 }, inputs: { ...made.inputs, goalRateBpWeek: 0 } }));
    await undoLogWeight(weighed, ctx);
    await online();
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it.each([["training days", { trainingWeekdays: [0, 2] }], ["activity", { activity: "active" }], ["goal", { goal: "gain" }]] as const)("keeps the %s that another phone set after a weigh-in", async (_what, inputs) => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60), { id: _id, revision: _n, ...made } = revisions.at(-1)!;
    void _id; void _n;
    vi.stubGlobal("fetch", server);
    pull(add({ ...made, inputs: { ...made.inputs, ...inputs } as TargetRevision["inputs"] }));
    const written = revisions.length;
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your targets have changed since");
    expect(revisions).toHaveLength(written);
  });

  it.each([["target", () => kcal(2600)], ["profile", () => profile({ activityLevel: "active" })]])("undoes a %s card when the server recomputed the targets by itself after it", async (_kind, tap) => {
    const first = await tap(), { id: _id, revision: _n, ...made } = revisions.at(-1)!;
    void _id; void _n;
    pull(add({ ...made, rest: { ...made.rest, kcal: made.rest.kcal - 5 } }));
    await undoSettingsAction(first, ctx);
    expect(held()).toEqual({ phone: null, server: null, activity: "moderate" });
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("keeps the targets of a body fat value set after a profile card", async () => {
    const first = await profile({ activityLevel: "active" });
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, bodyFatPct: 30 } });
    pull(add({ ...revisions.at(-1)! }));
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow("changed since");
  });

  it("takes back only the weight when another phone logged a later one", async () => {
    const weighed = await weigh(60), { id: _id, revision: _n, ...made } = revisions.at(-1)!;
    void _id; void _n;
    pull(add({ ...made, inputs: { ...made.inputs, weightKg: 62 } }));
    const written = revisions.length;
    await undoLogWeight(weighed, ctx);
    expect([getDay(TODAY)?.weightLb, revisions.length]).toEqual([undefined, written]);
  });

  it("follows the newest weight that is left, in whatever order three days are undone", async () => {
    const wrong: string[] = [];
    for (let mix = 0; mix < 8; mix += 1) for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const dates = ["2026-10-18", "2026-10-19", TODAY], kg = dates.map((_, i) => ((mix >> i) % 2 ? 62 : 60)), cards = [];
      for (const [i, date] of dates.entries()) cards.push(await weigh(kg[i], date));
      const left = new Map(kg.entries()), after: number[] = [], expected: number[] = [];
      for (const i of order) {
        await undoLogWeight(cards[i], ctx);
        left.delete(i);
        after.push(Math.round(loadStore().settings.activeTargetProfile!.inputs!.weightKg * 100) / 100);
        expected.push([...left.values()].at(-1) ?? 58);
      }
      if (String(after) !== String(expected)) wrong.push(`${kg} undone ${order}: ${after}, not ${expected}`);
      expect(dates.map((date) => getDay(date)?.weightLb)).toEqual([undefined, undefined, undefined]);
    }
    expect(wrong).toEqual([]);
  });

  it("follows the newest weight that is left when a weight came back after another one", async () => {
    const cards = [await weigh(60, "2026-10-17"), await weigh(62, "2026-10-18"), await weigh(60, "2026-10-19"), await weigh(60)];
    for (const [i, left] of [[2, 60], [0, 60], [3, 62], [1, 58]] as const) {
      await undoLogWeight(cards[i], ctx);
      expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(left, 2);
    }
  });

  it.each([["a target card was undone", async () => undoSettingsAction(await kcal(2300), ctx)],
    ["the server recomputed the targets by itself", async () => pull(add({ ...revisions.at(-1)! }))]])("leaves no targets of a removed weight when two days had the same one and %s in between", async (_what, between) => {
    const first = await weigh(60, "2026-10-19"), second = await weigh(60);
    await undoLogWeight(first, ctx);
    await between();
    await undoLogWeight(second, ctx);
    expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(58, 2);
  });

  it("leaves no targets of a removed weight when the first of two equal ones was logged offline and a third day was undone before", async () => {
    vi.stubGlobal("fetch", offline);
    const first = await weigh(60, "2026-10-18");
    vi.stubGlobal("fetch", server);
    await online();
    const second = await weigh(60, "2026-10-19"), third = await weigh(62);
    for (const [undone, left] of [[third, 60], [first, 60], [second, 58]] as const) {
      await undoLogWeight(undone, ctx);
      expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(left, 2);
    }
  });

  it("puts the targets back with the older card when the Undo of the newest one could not", async () => {
    const first = await weigh(60, "2026-10-19"), second = await weigh(62);
    vi.stubGlobal("fetch", (async (input, init) => { if (String(init?.body).includes('"restore"')) throw new TypeError("fetch failed"); return server(input, init); }) as typeof fetch);
    await expect(undoLogWeight(second, ctx)).rejects.toThrow();
    vi.stubGlobal("fetch", server);
    await undoLogWeight(first, ctx);
    expect(loadStore().settings.activeTargetProfile!.inputs!.weightKg).toBeCloseTo(58, 2);
  });

  it("keeps a macro split set after a weigh-in", async () => {
    const split = (carbs: number, fat: number) => {
      const { id: _id, revision: _n, ...made } = revisions.at(-1)!, day = { kcal: 2200, protein: 130, carbs, fat };
      void _id; void _n;
      pull(add({ ...made, source: "manual", training: day, rest: day, pins: { trainingKcal: 2200, restKcal: 2200, proteinG: 130 },
        inputs: { ...revisions[0].inputs!, formulaName: "manual-macro-v1" } } as Omit<TargetRevision, "id" | "revision">));
    };
    split(240, 80);
    const weighed = await weigh(60);
    split(285, 60);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your targets have changed since");
    expect(loadStore().settings.activeTargetProfile!.training.fat).toBe(60);
  });

  it("skips the targets of a weigh-in that was undone before, also after the app was closed", async () => {
    const first = await weigh(60, "2026-10-19"), second = await weigh(62);
    await undoLogWeight(first, ctx);
    await resume();
    await undoLogWeight(second, ctx);
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it.each([
    ["the person", () => { saveStore({ ...loadStore(), settings: { ...loadStore().settings, bodyFatSource: "dexa" } }); pull(add({ ...revisions.at(-1)! })); }],
    ["another phone", () => pull(add({ ...revisions.at(-1)!, inputs: { ...revisions.at(-1)!.inputs, trainingWeekdays: [0, 2] } }))],
  ])("keeps what %s changed between two weigh-ins of the same weight when the older one is undone first", async (_who, change) => {
    const first = await weigh(60, "2026-10-19");
    change();
    const second = await weigh(60), written = revisions.length;
    await undoLogWeight(first, ctx); await undoLogWeight(second, ctx);
    expect(revisions).toHaveLength(written);
  });

  it("keeps the targets of a later weigh-in when the newest one changed none", async () => {
    const first = await weigh(60, "2026-10-18");
    await weigh(62, "2026-10-19");
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).startsWith("/api/targets")
      ? Response.json({ error: "below_floor", floor: "kcal", dayType: "rest", minimum: 1500, message: "Too low." }, { status: 422 }) : server(input, init))) as typeof fetch);
    await weigh(64);
    vi.stubGlobal("fetch", server);
    const written = revisions.length;
    await undoLogWeight(first, ctx);
    expect(revisions).toHaveLength(written);
  });

  it.each([62, 60])("puts the targets back when the later weight is dated after the phone's day (%s kg)", async (kg) => {
    const weighed = await weigh(60);
    await weigh(kg, "2026-10-21");
    if (kg === 60) pull(add({ ...revisions.at(-1)! })); // The server wrote the same targets again.
    await undoLogWeight(weighed, ctx);
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("keeps a body fat source set after a weigh-in", async () => {
    const weighed = await weigh(60);
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, bodyFatSource: "dexa" } });
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Your targets have changed since");
  });

  it("finishes a second try when the weight is back and the person set a target in between", async () => {
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(init?.body).includes('"restore"')) throw new TypeError("fetch failed");
      return server(input, init);
    }) as typeof fetch);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow();
    vi.stubGlobal("fetch", server);
    await kcal(2300);
    await undoLogWeight(weighed, ctx);
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(held()).toMatchObject({ phone: 2300, server: 2300 });
  });

  it("keeps the rest-day target set after a training-day target card", async () => {
    const first = await kcal(2600);
    await kcal(1700, "rest");
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow("Your targets have changed since");
    expect(loadStore().settings).toMatchObject({ trainingKcal: 2600, restKcal: 1700 });
  });

  it("keeps a proposal that was approved after a weigh-in, and takes its numbers for a change", async () => {
    const weighed = await weigh(60), { id: _id, revision: _n, ...made } = revisions.at(-1)!;
    void _id; void _n;
    pull(add({ ...made, source: "proposal", training: { ...made.training, kcal: made.training.kcal + 150 } }));
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow("Log the right weight to replace it.");
    expect(getDay(TODAY)?.weightLb).toBeCloseTo(132.28, 1);
  });

  it("finishes a profile Undo whose answer was lost, after the sync brought the targets", async () => {
    const first = await profile({ activityLevel: "active" });
    vi.stubGlobal("fetch", lost);
    await expect(undoSettingsAction(first, ctx)).rejects.toThrow();
    vi.stubGlobal("fetch", server); pull(revisions.at(-1)!);
    expect(held().activity).toBe("active");
    await undoSettingsAction(first, ctx);
    expect(held().activity).toBe("moderate");
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("finishes a weigh-in Undo whose answer was lost, after the sync brought the targets", async () => {
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", lost);
    await expect(undoLogWeight(weighed, ctx)).rejects.toThrow();
    vi.stubGlobal("fetch", server); pull(revisions.at(-1)!);
    await undoLogWeight(weighed, ctx);
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("undoes two weigh-ins of one day that were logged offline, the newest first", async () => {
    vi.stubGlobal("fetch", offline);
    const first = await weigh(60), second = await weigh(61);
    vi.stubGlobal("fetch", server);
    await online();
    await undoLogWeight(second, ctx);
    expect(getDay(TODAY)?.weightLb).toBeCloseTo(132.28, 1);
    await undoLogWeight(first, ctx);
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("undoes a weigh-in whose targets had to wait, after a target card and its Undo", async () => {
    vi.stubGlobal("fetch", offline);
    const weighed = await weigh(60);
    vi.stubGlobal("fetch", server);
    await undoSettingsAction(await kcal(2600), ctx);
    await undoLogWeight(weighed, ctx);
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("undoes a weigh-in that changed no target, and keeps the target set after it", async () => {
    await weigh(58);
    const written = revisions.length, late = await weigh(58.4, "2026-10-19");
    expect(revisions).toHaveLength(written);
    await kcal(2300);
    await undoLogWeight(late, ctx);
    expect(getDay("2026-10-19")?.weightLb).toBeUndefined();
    expect(held()).toMatchObject({ phone: 2300, server: 2300 });
  });

  it("still undoes each card, the newest first", async () => {
    const weighed = await weigh(60), active = await profile({ activityLevel: "active" }), first = await kcal(2600), second = await kcal(2200);
    await undoSettingsAction(second, ctx);
    expect(held().phone).toBe(2600);
    await undoSettingsAction(first, ctx);
    expect(held()).toEqual({ phone: null, server: null, activity: "active" });
    await undoSettingsAction(active, ctx);
    expect(held().activity).toBe("moderate");
    await undoLogWeight(weighed, ctx);
    expect(getDay(TODAY)?.weightLb).toBeUndefined();
    expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });

  it("undoes a card saved before it kept what it wrote", async () => {
    const first = await kcal(2600);
    await undoSettingsAction({ ...first, written: undefined }, ctx);
    expect(held()).toMatchObject({ phone: null, server: null });
  });

  it("reads the targets of its own account after a switch and back", async () => {
    const first = await kcal(2600);
    await resume(OTHER_USER);
    saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, trainingKcal: 1900 } });
    await resume();
    await undoSettingsAction(first, ctx);
    expect(held()).toMatchObject({ phone: null, server: null });
    await resume(OTHER_USER);
    expect(loadStore().settings.trainingKcal).toBe(1900);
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
