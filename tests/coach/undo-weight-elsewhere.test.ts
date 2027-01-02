// @vitest-environment jsdom
/** A weight that the coach logged on one phone, taken back on another one. Both phones and the server keep their own data here. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { UNDO_PHONE_ONLY_REASON } from "@/lib/coach/undo-client";
import { NOT_READ_REASON } from "@/lib/coach/undo-newest";
import { isPhoneUndoable } from "@/lib/coach/undo-types";
import { WEIGHT_TOO_OLD_REASON } from "@/lib/coach/undo-weight-elsewhere";
import { accountHandle } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { fetchDaily } from "@/lib/health-client";
import { emptyDay } from "@/lib/health/daily";
import { lbToKg } from "@/lib/health/units";
import { __resetWeighInDrain, drainWeighIns, saveWeighIn, WEIGHT_CHANGED } from "@/lib/health/weigh-in-client";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { toUndoView } from "@/lib/server/coach-undo";
import { isoDaysBefore } from "@/lib/settings/date";
import { __resetStoreCache, defaultStore, getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { closeAllAccountDbs, putRow } from "@/lib/sync/idb";
import { drainPendingTargetRevisions } from "@/lib/targets/client";
import { settingsWithTargetRevisions } from "@/lib/targets/revision";
import { headerPillLb } from "@/lib/today/water-and-weight";
import type { Settings, TargetRevision } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

const TODAY = "2026-10-20", EVE = "2026-10-19", BEFORE = "2026-10-18", NOW = new Date(`${TODAY}T12:00:00Z`), DAYS = [1, 3, 4, 5];
const PROFILE = { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 58, activityLevel: "moderate", goal: "maintain", trainingWeekdays: DAYS } as const;
const base = () => ({ ...defaultStore().settings, ...PROFILE, trainingWeekdays: [...DAYS] }) as Settings;
const sync = vi.hoisted(() => ({ syncOnce: vi.fn() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<object>()), syncOnce: sync.syncOnce, flushOutboxNow: async () => true }));

// The server.
let revisions: TargetRevision[], typed: Map<string, number>, scale: Map<string, number>, kept: Parameters<typeof toUndoView>[0][], asked: string[];
const add = (rev: Omit<TargetRevision, "id" | "revision">) => {
  const n = revisions.length + 1, full = { ...rev, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, revision: n } as TargetRevision;
  revisions = [...revisions, full]; return full;
};
const record = (said: { actionId: string; kind: string; token: Record<string, unknown>; undone?: true }) => {
  let row = kept.find((r) => r.action_id === said.actionId);
  if (!row) {
    row = { id: `u${kept.length}`, action_id: said.actionId, kind: said.kind, inverse: said.token, thread_id: null, message_id: null, record_mode: "legacy",
      source_check: null, expected_rev: null, created_at: NOW.toISOString(), expires_at: "2099-01-01T00:00:00Z", undone_at: null } as unknown as (typeof kept)[number];
    kept = [...kept, row];
  }
  if (said.undone) row.undone_at ??= NOW.toISOString();
  return row;
};
const changed = () => Response.json({ error: "weight_changed", message: "Your weight has changed since." }, { status: 409 });
const server = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input), "http://x"), method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) : null;
  asked.push(`${method} ${url.pathname}${body?.operation ? ` ${body.operation}` : ""}`);
  if (url.pathname === "/api/coach/undo") {
    if (method === "POST") return Response.json({ undo: toUndoView(record(body), NOW) });
    const row = kept.find((r) => r.action_id === url.searchParams.get("actionId")), view = row && toUndoView(row, NOW);
    return Response.json({ undos: view ? [{ ...view, ...(view.phoneUndoable ? { token: row.inverse } : {}) }] : [], next: null });
  }
  if (url.pathname === "/api/targets") {
    if (!body) return Response.json({ status: "ready", target: { revision: revisions.at(-1) } });
    if (body.operation === "restore") return Response.json({ revision: add({ ...revisions.find((r) => r.id === body.revisionId)!, effectiveFrom: body.effectiveFrom }) });
    return Response.json({ revision: add(deriveTargetRevision({ settings: { ...defaultStore().settings, ...body.settings, trainingWeekdays: body.trainingWeekdays },
      latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom, trainingWeekdays: body.trainingWeekdays, source: body.source })) });
  }
  if (url.pathname === "/api/health/daily") {
    const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
    const count = (Date.parse(to) - Date.parse(from)) / 86_400_000, days = Array.from({ length: count + 1 }, (_, i) => isoDaysBefore(to, count - i)).map((d) => ({ ...emptyDay(d), body_mass_kg: scale.get(d) ?? typed.get(d) ?? null,
      provenance: scale.has(d) || typed.has(d) ? { body_mass: { kind: scale.has(d) ? "apple_healthkit" : "manual", end: `${d}T07:00:00Z` } } : {} }));
    return Response.json({ days, sources: [] });
  }
  if (url.pathname === "/api/health/weigh-in") {
    const date = body?.localDate ?? url.searchParams.get("date")!, was = typed.get(date) ?? null;
    const seen: (number | null)[] | null = body ? body.over ?? null : url.searchParams.has("lb") ? [Number(url.searchParams.get("lb"))] : null;
    if (seen && !(method === "DELETE" && was === null) && !seen.some((lb) => (lb === null ? null : lbToKg(lb)) === was)) return changed();
    if (method === "DELETE") return typed.delete(date) ? new Response(null, { status: 204 }) : Response.json({ error: "not_found" }, { status: 404 });
    typed.set(date, lbToKg(body.lb));
    return Response.json({ kg: lbToKg(body.lb), sampleId: "s", ...(seen ? {} : { replacedKg: was }) });
  }
  return Response.json({ error: "not_found" }, { status: 404 });
}) as typeof fetch;

// The phones.
type Phone = { idb: IDBFactory; items: Map<string, string> };
let phones: Record<"a" | "b", Phone>, here: "a" | "b", made: Map<string, { on: "a" | "b"; token: Parameters<typeof undoCoachAction>[1] }>;
/** The row of a revision, as a sync pass keeps it. */
const profileRow = ({ id, revision, source, effectiveFrom, training, rest, pins, inputs }: TargetRevision) => ({ id, rev: revision, effective_from: effectiveFrom, target_source: source, training_macros: training, rest_macros: rest,
  pin_training_kcal: pins.trainingKcal, pin_rest_kcal: pins.restKcal, pin_protein_g: pins.proteinG, input_weight_kg: inputs.weightKg, input_weight_source: inputs.weightSource, input_training_weekdays: inputs.trainingWeekdays,
  input_activity_level: inputs.activity, input_goal: inputs.goal, goal_rate_bp_week: inputs.goalRateBpWeek, formula_name: inputs.formulaName });
const pull = async (today = TODAY) => {
  for (const r of revisions) await putRow(accountHandle(), "target_profiles", r.id!, profileRow(r));
  if (revisions.length) saveStore({ ...loadStore(), settings: settingsWithTargetRevisions(loadStore().settings, revisions, today) });
};
/** `idle`: the app stayed open, so it has not read the days again. */
const on = async (name: "a" | "b", idle = false) => {
  await closeAllAccountDbs(); const { idb, items } = phones[name]; globalThis.indexedDB = idb;
  vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), clear: () => items.clear(),
    key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } });
  __resetStoreCache(); __resetWeighInDrain(); resetApplyState(); here = name; await pull();
  if (!idle) await fetchDaily(accountHandle(), "2026-10-06", TODAY); // As Today does when the app opens.
};
const ctx = { owner: TEST_USER, now: NOW }, held = (date = TODAY) => getDay(date)?.weightLb;
let n = 0;
const weigh = async (kg: number, date = TODAY) => {
  const a = { kind: "log_weight", actionId: `w${++n}`, flagged: [], kg, date } as unknown as CoachAction;
  const done = await applyCoachAction(a, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true });
  if (done.status !== "applied") throw new Error(JSON.stringify(done));
  await vi.waitFor(() => expect(kept.some((r) => r.action_id === a.actionId)).toBe(true));
  made.set(a.actionId, { on: here, token: done.token });
  return a.actionId;
};
/** Its own phone has what the card kept. */
const undo = (actionId: string) => undoCoachAction(actionId, made.get(actionId)!.on === here ? made.get(actionId)!.token : null, ctx);
const open = (actionId: string) => kept.find((r) => r.action_id === actionId)!.undone_at === null;
const inForce = () => Math.round(revisions.at(-1)!.inputs!.weightKg * 100) / 100;
/** The server fails the requests that this finds. */
const stop = (hit: (url: string, init?: RequestInit) => boolean) => vi.stubGlobal("fetch", (async (input, init) => { if (hit(String(input), init)) throw new TypeError("offline"); return server(input, init); }) as typeof fetch);
/** Without the reads, what an Undo wrote. */
const writes = () => asked.filter((a) => !a.startsWith("GET") && !a.includes("/api/coach/undo"));

const newWorld = async () => {
  await closeAllAccountDbs(); revisions = []; typed = new Map(); scale = new Map(); kept = []; asked = []; made = new Map();
  phones = { a: { idb: new IDBFactory(), items: new Map() }, b: { idb: new IDBFactory(), items: new Map() } };
  add(deriveTargetRevision({ settings: base(), latestWeighInKg: null, today: "2026-10-01", trainingWeekdays: DAYS }));
  for (const name of ["a", "b"] as const) { await on(name); saveStore({ ...defaultStore(), settings: base() }); await pull(); }
  await on("a");
};
beforeEach(async () => {
  await resetTestAccount(); vi.stubGlobal("fetch", server); vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  sync.syncOnce.mockReset().mockImplementation(async () => { await pull(); return { pull: { hasMore: false, projectionError: null } }; });
  await newWorld();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Undo of a weight on another phone", () => {
  it("gives the targets from before an own one the weight that was logged since", async () => {
    const target = { kind: "set_targets", actionId: `t${++n}`, flagged: [], dayType: "both", kcal: 2100 } as unknown as CoachAction;
    const done = await applyCoachAction(target, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true }); if (done.status !== "applied") throw new Error("not applied"); made.set(target.actionId, { on: "a", token: done.token });
    await vi.waitFor(() => expect(kept).toHaveLength(1)); typed.set(TODAY, 60); await undo(target.actionId);
    expect([inForce(), revisions.at(-1)!.source, loadStore().settings.activeTargetProfile!.id]).toEqual([60, "derived", revisions.at(-1)!.id]);
  });
  it("on its own phone, leaves an own target alone that this phone did not read yet", async () => {
    const card = await weigh(60), { id: _i, revision: _r, ...last } = revisions.at(-1)!; void _i; void _r;
    const own = add({ ...last, source: "manual", pins: { ...last.pins, trainingKcal: 2300 }, training: { ...last.training, kcal: 2300 } });
    await expect(undo(card)).rejects.toThrow("Your targets were left as they are now"); expect([typed.has(TODAY), revisions.at(-1)!.id]).toEqual([false, own.id]);
  });
  it("takes the weight away, and puts the targets from before it back", async () => {
    const card = await weigh(60); expect([typed.get(TODAY), inForce()]).toEqual([60, 60]);
    await on("b"); let told = 0; window.addEventListener(BODY_CHANGED_EVENT, () => { told += 1; }, { once: true }); await undo(card);
    expect([typed.has(TODAY), inForce(), held()]).toEqual([false, 58, undefined]); expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
    expect(loadStore().settings.activeTargetProfile!.id).toBe(revisions.at(-1)!.id);
    await vi.waitFor(() => { expect(open(card)).toBe(false); expect(told).toBe(1); }); expect(headerPillLb(TODAY, held())).toBeNull();
    asked = []; expect(await undo(card), "a second tap").toEqual({ already: true }); expect(writes()).toEqual([]);
  });
  it("gives back the weight from before it, also one that a third phone logged", async () => {
    await weigh(59); await on("b"); const card = await weigh(61); await on("a"); expect(lbToKg(held()!)).toBe(61);
    await undo(card); expect([typed.get(TODAY), inForce()]).toEqual([59, 59]); expect(lbToKg(held()!)).toBe(59);
  });
  it("leaves a weight alone that was logged after it, and says so", async () => {
    const card = await weigh(60); await on("b"); await weigh(62); await on("a"); await on("b"); asked = [];
    await expect(undo(card)).rejects.toThrow(WEIGHT_CHANGED); expect([typed.get(TODAY), inForce(), open(card), writes()]).toEqual([62, 62, true, []]);
  });
  it("leaves it alone while a newer one waits on this phone", async () => {
    const card = await weigh(60); await on("b"); updateDay(TODAY, { weightLb: 140 });
    await saveWeighIn(TODAY, 140, { tz: "UTC", fetchImpl: (async () => { throw new TypeError("offline"); }) as typeof fetch }); asked = [];
    await expect(undo(card)).rejects.toThrow(WEIGHT_CHANGED); expect([typed.get(TODAY), held(), writes()]).toEqual([60, 140, []]);
    await drainWeighIns(accountHandle(), {}); expect(typed.get(TODAY)).toBe(lbToKg(140));
  });
  it("changes nothing when it cannot read the weights, and does it at the next try", async () => {
    const card = await weigh(60); await on("b");
    vi.stubGlobal("fetch", (async (input, init) => { if (String(input).includes("/daily")) throw new TypeError("offline"); return server(input, init); }) as typeof fetch); asked = [];
    await expect(undo(card)).rejects.toThrow(NOT_READ_REASON); expect([typed.get(TODAY), held(), open(card), writes()]).toEqual([60, undefined, true, []]);
    vi.stubGlobal("fetch", server); await undo(card); expect([typed.has(TODAY), inForce()]).toEqual([false, 58]);
  });
  it("holds no copy of the weight when the server refused the Undo", async () => {
    const card = await weigh(60); await on("b");
    vi.stubGlobal("fetch", (async (input, init) => (init?.method === "DELETE" ? Response.json({ error: "rate_limited" }, { status: 429 }) : server(input, init))) as typeof fetch);
    await expect(undo(card)).rejects.toThrow("Weight kept"); expect([typed.get(TODAY), held(), inForce(), open(card)]).toEqual([60, undefined, 60, true]);
  });
  it("puts the targets back at the second try when the first one stopped after the weight", async () => {
    const card = await weigh(60); await on("b");
    vi.stubGlobal("fetch", (async (input, init) => { if (String(init?.body).includes('"restore"')) throw new TypeError("offline"); return server(input, init); }) as typeof fetch);
    await expect(undo(card)).rejects.toThrow(); expect([typed.has(TODAY), inForce(), open(card)]).toEqual([false, 60, true]);
    vi.stubGlobal("fetch", server); await undo(card); expect(inForce()).toBe(58); await vi.waitFor(() => expect(open(card)).toBe(false));
  });
  it("keeps the targets that the person set after the weight, and the weight with them", async () => {
    const card = await weigh(60), { id: _i, revision: _r, ...last } = revisions.at(-1)!; void _i; void _r;
    await on("b"); add({ ...last, source: "manual", pins: { ...last.pins, trainingKcal: 2300 }, training: { ...last.training, kcal: 2300 } }); asked = [];
    await expect(undo(card)).rejects.toThrow("Your targets have changed since"); expect([typed.get(TODAY), held(), writes()]).toEqual([60, undefined, []]);
  });
  it("takes back only the weight when a later day has another one, on whatever phone", async () => {
    const card = await weigh(60, EVE); await on("b"); await weigh(62); const written = revisions.length;
    await undo(card); expect([typed.has(EVE), typed.get(TODAY), revisions.length]).toEqual([false, 62, written]);
  });
  it("does not go back to targets of a weight that is gone", async () => {
    const first = await weigh(60, EVE), second = await weigh(62); await undo(first); expect([typed.has(EVE), inForce()]).toEqual([false, 62]);
    await on("b"); await undo(second); expect([typed.size, inForce()]).toEqual([0, 58]); expect(revisions.at(-1)!.training).toEqual(revisions[0].training);
  });
  it("makes the targets again at the next try when the connection stops after the weight, and leaves none waiting", async () => {
    const first = await weigh(60, EVE), second = await weigh(62); await undo(first); await on("b"); stop((url) => url.startsWith("/api/targets"));
    await expect(undo(second)).rejects.toThrow("Your weight was taken back"); expect([typed.size, inForce(), open(second)]).toEqual([0, 62, true]); vi.stubGlobal("fetch", server);
    await drainPendingTargetRevisions(accountHandle()); expect(inForce()).toBe(62); await undo(second); expect(inForce()).toBe(58); await vi.waitFor(() => expect(open(second)).toBe(false));
  });
  it("does not go over the targets of a newer weight later", async () => {
    const first = await weigh(60, EVE), second = await weigh(62); await undo(first); await on("b"); stop((url) => url.startsWith("/api/targets")); await undo(second).catch(() => {});
    vi.stubGlobal("fetch", server); await on("a"); await weigh(63); expect(inForce()).toBe(63);
    await on("b"); await drainPendingTargetRevisions(accountHandle()); expect([typed.get(TODAY), inForce()]).toEqual([63, 63]);
  });
  it("goes back to targets whose weigh-in is from before the days that it can read", async () => {
    const { id: _i, revision: _r, ...first } = revisions[0], old = { ...first, inputs: { ...first.inputs, weightKg: 64, weightSource: "weigh-in" as const } }; void _i; void _r;
    add({ ...old, effectiveFrom: "2026-05-01" }); add({ ...old, effectiveFrom: "2026-10-10" }); await on("a"); const card = await weigh(62); expect(inForce()).toBe(62);
    await on("b"); asked = []; await undo(card); expect([typed.size, inForce()]).toEqual([0, 64]); expect(writes()).toContain("POST /api/targets restore");
  });
  it("takes back the typed weight that a scale hides", async () => {
    const card = await weigh(60); scale.set(TODAY, 60.4); await on("b"); await undo(card); expect([typed.has(TODAY), inForce()]).toEqual([false, 58]);
    await on("a"); const other = await weigh(61); await on("b"); typed.set(TODAY, 63); await expect(undo(other)).rejects.toThrow(WEIGHT_CHANGED); expect(typed.get(TODAY)).toBe(63);
  });
  it.each([["a", null], ["b", null], ["a", 59], ["b", 59]] as const)("keeps it taken back when an earlier try on phone %s still waits there, with %s before it", async (first, before) => {
    if (before) await weigh(before);
    const card = await weigh(60); await on(first); stop((url) => url.includes("weigh-in")); await expect(undo(card)).rejects.toThrow("Weight kept"); vi.stubGlobal("fetch", server);
    await on(first === "a" ? "b" : "a"); await undo(card); await vi.waitFor(() => expect(open(card)).toBe(false)); expect([typed.get(TODAY) ?? null, inForce()]).toEqual([before, before ?? 58]);
    await on(first); await drainWeighIns(accountHandle(), {}); expect([typed.get(TODAY) ?? null, inForce()]).toEqual([before, before ?? 58]);
  });
  it("still sends the weight of a failed Undo again when no other phone took it back", async () => {
    const card = await weigh(60); stop((url, init) => url.includes("weigh-in") && init?.method === "POST");
    const lost = globalThis.fetch; vi.stubGlobal("fetch", (async (input, init) => { const res = await lost(input, init); if (init?.method === "DELETE") throw new TypeError("offline"); return res; }) as typeof fetch);
    await expect(undo(card)).rejects.toThrow("Weight kept"); expect(typed.size).toBe(0);
    stop((url) => url.includes("/api/coach/undo")); await drainWeighIns(accountHandle(), {}); expect(typed.size, "it cannot read the card").toBe(0);
    vi.stubGlobal("fetch", server); await drainWeighIns(accountHandle(), {}); expect([typed.get(TODAY), held() && lbToKg(held()!), inForce()]).toEqual([60, 60, 60]);
  });
  it("does not give back a weight that another phone took away, when this one logs a new one before it has read that", async () => {
    const first = await weigh(60); await on("b"); await undo(first); await on("a", true); expect(lbToKg(held()!)).toBe(60);
    const second = await weigh(61); await undo(second); expect([typed.size, held(), inForce()]).toEqual([0, undefined, 58]);
  });
  it.each(["a", "b"] as const)("puts the targets right on phone %s when they were made from the weight again before a second try", async (name) => {
    const card = await weigh(60); stop((_url, init) => String(init?.body).includes('"restore"')); await expect(undo(card)).rejects.toThrow(); vi.stubGlobal("fetch", server);
    const { settings } = loadStore(); add(deriveTargetRevision({ settings: { ...settings, heightCm: 170 }, latestWeighInKg: 60, today: TODAY, trainingWeekdays: DAYS }));
    for (const phone of ["a", "b"] as const) { await on(phone); saveStore({ ...loadStore(), settings: { ...loadStore().settings, heightCm: 170 } }); }
    await on(name); await undo(card); expect([typed.size, inForce()]).toEqual([0, 58]);
    expect(revisions.at(-1)!.training).toEqual(deriveTargetRevision({ settings: { ...settings, heightCm: 170 }, latestWeighInKg: null, today: TODAY, trainingWeekdays: DAYS }).training);
  });
  it.each(["a", "b"] as const)("follows a weight for an earlier day that was logged after the card, on phone %s", async (name) => {
    const card = await weigh(62); await weigh(60, EVE); await on(name); await undo(card); expect([typed.get(EVE), typed.has(TODAY), inForce()]).toEqual([60, false, 60]);
  });
  it("does not go by its own copy of a weight that is gone under one of a scale", async () => {
    const first = await weigh(60, EVE), second = await weigh(62); scale.set(EVE, 60.4); await on("b"); await undo(first);
    await on("a"); await undo(second); expect([typed.size, inForce()]).toEqual([0, 60.4]);
  });
  it("replaces the targets of the day of the card on a phone that is still a day behind", async () => {
    const card = await weigh(60); await on("b"); const early = new Date(`${EVE}T12:00:00Z`); vi.setSystemTime(early);
    sync.syncOnce.mockImplementation(async () => { await pull(EVE); return { pull: { hasMore: false, projectionError: null } }; });
    await undoCoachAction(card, null, { ...ctx, now: early }); const last = revisions.filter((r) => r.effectiveFrom <= TODAY).sort((x, y) => x.effectiveFrom.localeCompare(y.effectiveFrom) || x.revision - y.revision).at(-1)!;
    expect([typed.size, last.inputs!.weightKg, loadStore().settings.activeTargetProfile!.inputs!.weightKg]).toEqual([0, 58, 58]);
  });
  it("puts the targets back on its own phone when the days do not come", async () => {
    const card = await weigh(60), limit = DEADLINES.undo; DEADLINES.undo = 50;
    try {
      vi.stubGlobal("fetch", ((input, init) => (String(input).includes("/daily") ? new Promise<Response>(() => {}) : server(input, init))) as typeof fetch);
      await undo(card); expect([typed.size, inForce()]).toEqual([0, 58]);
    } finally { DEADLINES.undo = limit; }
  });
  it("says so when the day is too long ago to read", async () => {
    const card = await weigh(60, "2026-07-01"); await on("b"); asked = []; await expect(undo(card)).rejects.toThrow(WEIGHT_TOO_OLD_REASON); expect(writes()).toEqual([]);
  });
  it("follows the newest weight that is left, in whatever order and on whatever phone three days are undone", async () => {
    const wrong: string[] = [];
    for (let mix = 0; mix < 8; mix += 1) for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) for (const where of ["bbb", "abb", "aab", "bab", "baa"]) {
      const dates = [BEFORE, EVE, TODAY], kg = dates.map((_, i) => ((mix >> i) % 2 ? 62 : 60)), cards: string[] = [];
      await newWorld(); for (const [i, date] of dates.entries()) cards.push(await weigh(kg[i], date));
      const left = new Map(kg.entries()), name = `${kg} undone ${order} on ${where}`;
      for (const [turn, i] of order.entries()) {
        await on(where[turn] as "a" | "b"); await undo(cards[i]).then(() => left.delete(i), (e: Error) => wrong.push(`${name}: ${e.message}`));
        const newest = [...left.values()].at(-1) ?? 58; if (inForce() !== newest) wrong.push(`${name}: targets of ${inForce()}, not ${newest}`);
        if (String([...typed.values()]) !== String([...left.values()])) wrong.push(`${name}: weights ${[...typed.values()]}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

describe("a weight that only its own phone can take back", () => {
  it("still waits there, waits there with its targets, or comes from an older app", () => {
    const done = { kind: "log_weight", date: TODAY, previousLb: null, lb: 132.28, targets: "[]", choices: "[]", sent: true };
    expect(isPhoneUndoable("log_weight", done)).toBe(true);
    for (const less of [{ sent: undefined }, { targetRequestId: "r" }, { lb: undefined }, { targets: undefined }, { choices: undefined }]) expect(isPhoneUndoable("log_weight", { ...done, ...less })).toBe(false);
  });
  it("is one that was logged without a connection", async () => {
    vi.stubGlobal("fetch", (async (input, init) => { if (String(input).startsWith("/api/health")) throw new TypeError("offline"); return server(input, init); }) as typeof fetch);
    const card = await weigh(60); vi.stubGlobal("fetch", server); await on("b"); await expect(undo(card)).rejects.toThrow(UNDO_PHONE_ONLY_REASON);
    await on("a"); await undo(card); expect(typed.size).toBe(0);
  });
});
