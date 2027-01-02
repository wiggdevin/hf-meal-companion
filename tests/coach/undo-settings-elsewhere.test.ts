// @vitest-environment jsdom
/** A target or a profile change that the coach made on one phone, taken back on another one. The sync is the real one, between two phones with their own data. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { UNDO_PHONE_ONLY_REASON } from "@/lib/coach/undo-client";
import { NOT_HERE_YET_REASON, NOTHING_HERE_REASON } from "@/lib/coach/undo-newest";
import { isPhoneUndoable, UNDO_INVERSE_MAX_BYTES } from "@/lib/coach/undo-types";
import { accountHandle } from "@/lib/device/account";
import { deriveTargetRevision, targetSourceFor } from "@/lib/profile/derive";
import { toUndoView } from "@/lib/server/coach-undo";
import { __resetStoreCache, defaultStore, loadStore, saveStore } from "@/lib/store";
import { resetSyncPasses, syncOnce } from "@/lib/sync/client";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import type { Settings, TargetRevision } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const TODAY = "2026-10-20", NOW = new Date(`${TODAY}T12:00:00Z`), DAYS = [1, 3, 4, 5];
const PROFILE = { sex: "female", birthYear: 1992, heightCm: 165, heightUnit: "ft_in", weightUnit: "lb", weightKg: 58, bodyFatPct: 27, bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-10-01",
  activityLevel: "moderate", goal: "maintain", goalRateBpWeek: null, trainingWeekdays: DAYS, onboardedAt: "2026-09-01T08:00:00.000Z" } as const;
type Name = "a" | "b";
type Token = Parameters<typeof undoCoachAction>[1];

// The server: the synced rows, the targets, and the record of each change of the coach.
let sync: FakeSyncServer, revisions: TargetRevision[], kept: Parameters<typeof toUndoView>[0][], bytes: number[], down: RegExp | null;
const targetRow = ({ id, revision, source, effectiveFrom, training, rest, pins, inputs }: TargetRevision) => ({ id, rev: revision, effective_from: effectiveFrom, target_source: source, training_macros: training,
  rest_macros: rest, pin_training_kcal: pins.trainingKcal, pin_rest_kcal: pins.restKcal, pin_protein_g: pins.proteinG, input_weight_kg: inputs.weightKg, input_weight_source: inputs.weightSource,
  input_training_weekdays: inputs.trainingWeekdays, input_activity_level: inputs.activity, input_goal: inputs.goal, goal_rate_bp_week: inputs.goalRateBpWeek, formula_name: inputs.formulaName });
const add = (rev: Omit<TargetRevision, "id" | "revision">) => {
  const n = revisions.length + 1, full = { ...rev, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, revision: n } as TargetRevision;
  revisions = [...revisions, full]; sync.seed("target_profiles", full.id!, targetRow(full)); return full;
};
const record = (said: { actionId: string; kind: string; token: Record<string, unknown>; undone?: true }) => {
  let row = kept.find((r) => r.action_id === said.actionId);
  if (!row) {
    row = { id: `u${kept.length}`, action_id: said.actionId, kind: said.kind, inverse: said.token, thread_id: null, message_id: null, record_mode: "legacy",
      source_check: null, expected_rev: null, created_at: NOW.toISOString(), expires_at: "2099-01-01T00:00:00Z", undone_at: null } as unknown as (typeof kept)[number];
    kept = [...kept, row]; bytes = [...bytes, JSON.stringify(said.token).length];
  }
  if (said.undone) row.undone_at ??= NOW.toISOString();
  return row;
};
const server = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input), "http://x"), method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) : null;
  if (down?.test(`${method} ${url.pathname}`)) return new Response("down", { status: 503 });
  if (url.pathname === "/api/coach/undo") {
    if (method === "POST") return Response.json({ undo: toUndoView(record(body), NOW) });
    const row = kept.find((r) => r.action_id === url.searchParams.get("actionId")), view = row && toUndoView(row, NOW);
    return Response.json({ undos: view ? [{ ...view, ...(view.phoneUndoable ? { token: row.inverse } : {}) }] : [], next: null });
  }
  if (url.pathname === "/api/targets") {
    if (body.operation === "restore") return Response.json({ revision: add({ ...revisions.find((r) => r.id === body.revisionId)!, effectiveFrom: body.effectiveFrom }) });
    return Response.json({ revision: add(deriveTargetRevision({ settings: { ...defaultStore().settings, ...body.settings, trainingWeekdays: body.trainingWeekdays },
      latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom, trainingWeekdays: body.trainingWeekdays, source: body.source })) });
  }
  const res = await sync.fetch(input, init);
  if (url.pathname !== "/api/sync/changes") return res;
  // The number of a revision is its own, not the count of the writes to its row.
  const page = await res.json() as { changes: { entity: string; entity_key: string; rev: number; current: object }[] };
  return Response.json({ ...page, changes: page.changes.map((c) => { const rev = c.entity === "target_profiles" ? revisions.find((r) => r.id === c.entity_key)!.revision! : c.rev; return { ...c, rev, current: { ...c.current, rev } }; }) });
}) as typeof fetch;

// The phones.
let phones: Record<Name, { idb: IDBFactory; items: Map<string, string> }>, here: Name, made: Map<string, { on: Name; token: Token }>, n = 0;
const pass = () => syncOnce(accountHandle());
const on = async (name: Name, { offline = false } = {}) => {
  await closeAllAccountDbs(); resetSyncPasses(); const { idb, items } = phones[name]; globalThis.indexedDB = idb;
  vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), clear: () => items.clear(),
    key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } });
  __resetStoreCache(); resetApplyState(); here = name; if (!offline) await pass();
};
const ctx = { owner: TEST_USER, now: NOW }, settings = () => loadStore().settings;
const act = (kind: string, rest: object) => ({ kind, actionId: `s${++n}`, flagged: [], ...rest }) as unknown as CoachAction;
/** `sent`: the choices reach the server too, as they do in the next moment. */
const card = async (a: CoachAction, { sent = true } = {}) => {
  const done = await applyCoachAction(a, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true });
  if (done.status !== "applied") throw new Error(JSON.stringify(done));
  await vi.waitFor(() => expect(kept.some((r) => r.action_id === a.actionId)).toBe(true));
  made.set(a.actionId, { on: here, token: done.token }); if (sent) await pass();
  return a.actionId;
};
const undo = async (id: string) => { const out = await undoCoachAction(id, made.get(id)!.on === here ? made.get(id)!.token : null, ctx); await pass(); return out; };
const open = (id: string) => kept.find((r) => r.action_id === id)!.undone_at === null;
/** What the person chose and the targets, as a phone shows them. */
const shown = () => {
  const { activeTargetProfile: t, ...s } = settings();
  return { ...Object.fromEntries(([...Object.keys(PROFILE), "trainingKcal", "restKcal", "proteinG"] as (keyof Settings)[]).map((k) => [k, (s as Settings)[k] ?? null])), training: t?.training, rest: t?.rest, goalOfTarget: t?.inputs?.goal };
};
const serverRow = () => sync.row("user_settings", "settings")!;
/** The server makes the targets again from its own row after each change of the settings. That must change nothing. */
const agree = () => {
  const row = serverRow(), active = revisions.at(-1)!, pins = { trainingKcal: row.training_kcal ?? null, restKcal: row.rest_kcal ?? null, proteinG: row.protein_g ?? null };
  expect(pins).toEqual(active.pins);
  const s = { ...defaultStore().settings, ...settingsProfileFromRow(row), ...pins } as Settings;
  const again = deriveTargetRevision({ settings: s, latestWeighInKg: null, today: TODAY, trainingWeekdays: s.trainingWeekdays ?? [], source: targetSourceFor(s) });
  expect([again.training, again.rest]).toEqual([active.training, active.rest]);
};

const world = async (over: Partial<Settings> = {}) => {
  await closeAllAccountDbs(); sync = new FakeSyncServer(); revisions = []; kept = []; bytes = []; made = new Map(); down = null;
  phones = { a: { idb: new IDBFactory(), items: new Map() }, b: { idb: new IDBFactory(), items: new Map() } };
  const start = { ...defaultStore().settings, ...PROFILE, trainingWeekdays: [...DAYS], ...over } as Settings;
  sync.seed("user_settings", "settings", { ...settingsProfileToRow(start), training_kcal: start.trainingKcal, rest_kcal: start.restKcal, protein_g: start.proteinG });
  add(deriveTargetRevision({ settings: start, latestWeighInKg: null, today: "2026-10-01", trainingWeekdays: DAYS, source: targetSourceFor(start) }));
  for (const name of ["b", "a"] as const) { await on(name); expect(shown()).toMatchObject({ ...PROFILE, ...over }); expect(settings().activeTargetProfile?.id).toBe(revisions[0].id); }
};
beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); vi.stubGlobal("fetch", server); vi.stubGlobal("indexedDB", new IDBFactory()); await resetTestAccount(); await world(); });
afterEach(async () => { await closeAllAccountDbs(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const CASES: [string, () => CoachAction, Partial<Settings>?][] = [
  ["a target for training days", () => act("set_targets", { dayType: "training", kcal: 2100 })],
  ["a target for all days with protein", () => act("set_targets", { dayType: "both", kcal: 2000, proteinG: 120 })],
  ["a target over an earlier one", () => act("set_targets", { dayType: "both", kcal: 2000 }), { trainingKcal: 2200, restKcal: 1900, proteinG: 110 }],
  ["a target that goes away", () => act("set_targets", { dayType: "both", kcal: null }), { trainingKcal: 2200, restKcal: 1900 }],
  ["a goal", () => act("update_profile", { goal: "lose_fat" })],
  ["a goal with a pace before", () => act("update_profile", { goal: "maintain" }), { goal: "lose_fat", goalRateBpWeek: -50 }],
  ["a height and a weight", () => act("update_profile", { heightCm: 170.18, weightKg: 63.50293180000001 })],
  ["a body fat", () => act("update_profile", { bodyFatPct: 24.5 })],
  ["a body fat where none was", () => act("update_profile", { bodyFatPct: 24.5 }), { bodyFatPct: null, bodyFatSource: null, bodyFatMeasuredOn: null }],
  ["a birth year, which no target shows", () => act("update_profile", { birthYear: 1990 })],
  ["training days and activity", () => act("update_profile", { trainingWeekdays: [0, 2, 6], activityLevel: "active" })],
  ["the units", () => act("update_profile", { weightUnit: "kg", heightUnit: "cm" })],
  ["a goal and a unit with an own target", () => act("update_profile", { goal: "gain_muscle", weightUnit: "kg" }), { trainingKcal: 2200 }],
];

describe("Undo of a target or a profile change on another phone", () => {
  // The phones here are on UTC (ctx.tz): without this, "tomorrow 00:30Z" is still today west of Greenwich.
  beforeEach(() => { vi.stubEnv("TZ", "UTC"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  it.each(CASES)("takes back %s", async (_what, make, before) => {
    if (before) await world(before);
    const was = shown(), id = await card(make()), changed = shown(); expect(changed).not.toEqual(was); agree();
    await on("b"); expect(shown()).toEqual(changed);
    expect(await undo(id)).toBeUndefined(); expect(shown()).toEqual(was); expect(open(id)).toBe(false); agree();
    expect(await undo(id), "a second tap").toEqual({ already: true });
    await on("a"); expect(shown(), "the first phone").toEqual(was); expect(await undo(id)).toEqual({ already: true }); expect(shown()).toEqual(was); agree();
  });

  it("keeps a target that was set on either phone since", async () => {
    for (const later of ["a", "b"] as const) {
      await world(); const id = await card(act("set_targets", { dayType: "both", kcal: 2100 }));
      await on(later); await card(act("set_targets", { dayType: "both", kcal: 1950 })); const now = shown();
      await on("b"); await expect(undo(id)).rejects.toThrow("Your targets have changed since"); expect(shown()).toEqual(now); expect(open(id)).toBe(true); agree();
    }
  });
  it("keeps another choice for the targets that was made since", async () => {
    const id = await card(act("set_targets", { dayType: "both", kcal: 2100 })); await card(act("update_profile", { heightCm: 180 })); const now = shown();
    await on("b"); await expect(undo(id)).rejects.toThrow("changed since"); expect(shown()).toEqual(now); agree();
  });
  it("takes back two cards, the newest first", async () => {
    const was = shown(), first = await card(act("update_profile", { goal: "lose_fat" })), between = shown(), second = await card(act("set_targets", { dayType: "both", kcal: 1800 }));
    await on("b"); await expect(undo(first)).rejects.toThrow("changed since"); await undo(second); expect(shown()).toEqual(between); await undo(first); expect(shown()).toEqual(was); agree();
  });

  it.each([["set_targets", () => act("set_targets", { dayType: "both", kcal: 2100 })], ["update_profile", () => act("update_profile", { goal: "lose_fat" })]] as const)(
    "waits when the other phone has not sent all of %s yet", async (_kind, make) => {
      const was = shown(), id = await card(make(), { sent: false }); const count = revisions.length;
      await on("b"); await expect(undo(id)).rejects.toThrow(NOT_HERE_YET_REASON); expect([revisions.length, open(id)]).toEqual([count, true]);
      await on("a"); await on("b"); await undo(id); expect(shown()).toEqual(was); expect(open(id)).toBe(false); agree();
      await on("a"); expect(shown()).toEqual(was); agree();
    });
  it("keeps the record open when nothing of the change is here", async () => {
    const id = await card(act("update_profile", { weightUnit: "kg" }), { sent: false }); await on("b"); await expect(undo(id)).rejects.toThrow(NOTHING_HERE_REASON); expect(open(id)).toBe(true);
    await on("a"); await on("b"); await undo(id); expect([settings().weightUnit, open(id)]).toEqual(["lb", false]);
  });

  it("finishes an Undo that stopped halfway", async () => {
    const was = shown(), id = await card(act("update_profile", { goal: "lose_fat", weightUnit: "kg" }));
    await on("b"); const store = await import("@/lib/sync/outbox"), fail = vi.spyOn(store, "mutateUserSettings").mockRejectedValueOnce(new Error("no room"));
    await expect(undo(id)).rejects.toThrow("no room"); fail.mockRestore(); expect(open(id)).toBe(true);
    await undo(id); expect(shown()).toEqual(was); expect(open(id)).toBe(false); agree();
  });
  it.each(["the row fails", "the answer is lost"])("finishes an Undo of a target when %s after the targets went back", async (how) => {
    const was = shown(), id = await card(act("set_targets", { dayType: "both", kcal: 2100, proteinG: 120 })); await on("b");
    const store = await import("@/lib/sync/outbox"), fail = how === "the row fails" ? vi.spyOn(store, "mutateUserSettings").mockRejectedValueOnce(new Error("stopped")) : null;
    if (!fail) vi.stubGlobal("fetch", (async (input, init) => { const res = await server(input, init); if (String(init?.body).includes('"restore"')) throw new TypeError("stopped"); return res; }) as typeof fetch);
    await expect(undo(id)).rejects.toThrow("stopped"); fail?.mockRestore(); vi.stubGlobal("fetch", server); expect(open(id)).toBe(true); expect(serverRow().training_kcal).toBe(2100);
    await on("b"); await undo(id); expect(shown()).toEqual(was); expect(open(id)).toBe(false); agree();
  });
  it("closes a card that changed nothing", async () => {
    const was = shown(), id = await card(act("update_profile", { goal: "maintain" })); await on("b"); expect(await undo(id)).toBeUndefined(); expect(shown()).toEqual(was); expect(open(id)).toBe(false); agree();
  });
  it.each([["set_targets", () => act("set_targets", { dayType: "both", kcal: 2100 })], ["update_profile", () => act("update_profile", { goal: "lose_fat" })]] as const)(
    "replaces the targets of %s that a phone made which is a day ahead", async (_kind, make) => {
      const was = shown(), a = make(), tomorrow = new Date("2026-10-21T00:30:00Z"); vi.setSystemTime(tomorrow);
      const done = await applyCoachAction(a, { ...ctx, now: tomorrow, rules: STAMP, tz: "UTC", confirmed: true }); await vi.waitFor(() => expect(kept).toHaveLength(1)); await pass();
      if (done.status !== "applied") throw new Error("not applied"); made.set(a.actionId, { on: "a", token: done.token }); expect(revisions.at(-1)!.effectiveFrom).toBe("2026-10-21");
      vi.setSystemTime(NOW); await on("b"); await undo(a.actionId); expect(open(a.actionId)).toBe(false); expect(revisions.at(-1)!.effectiveFrom).toBe("2026-10-21");
      vi.setSystemTime(tomorrow); for (const name of ["a", "b"] as const) { await on(name); expect(shown()).toEqual(was); } agree();
    });
  it("reads the newest data on its own phone too, and keeps what another phone set since", async () => {
    for (const [make, later] of [[() => act("set_targets", { dayType: "both", kcal: 2100 }), () => act("set_targets", { dayType: "both", kcal: 1950 })],
      [() => act("update_profile", { goal: "lose_fat" }), () => act("update_profile", { goal: "gain_muscle" })]]) {
      await world(); const id = await card(make()); await on("b"); await card(later()); const now = shown();
      await on("a", { offline: true }); await expect(undo(id)).rejects.toThrow("changed since"); expect(shown()).toEqual(now); expect(open(id)).toBe(true); agree();
    }
  });
  it("changes nothing when the server cannot be reached", async () => {
    const id = await card(act("set_targets", { dayType: "both", kcal: 2100 })), now = shown(); await on("b");
    for (const what of [/targets/, /sync\/changes/]) { down = what; await expect(undoCoachAction(id, null, ctx)).rejects.toThrow(); down = null; expect(shown()).toEqual(now); expect(open(id)).toBe(true); }
    await undo(id); expect(open(id)).toBe(false); agree();
  });

  it("keeps only what Undo reads, however many targets there were", async () => {
    const one = settings().targetHistory![0];
    saveStore({ ...loadStore(), settings: { ...settings(), targetHistory: Array.from({ length: 180 }, (_, i) => ({ ...one, id: `h${i}` })), dietPrefs: { flags: ["halal"], text: "private words" } } as Settings });
    for (const a of [act("set_targets", { dayType: "both", kcal: 2100 }), act("update_profile", { goal: "lose_fat" }), act("update_profile", { weightUnit: "kg" })]) await card(a, { sent: false });
    expect(Math.max(...bytes)).toBeLessThan(UNDO_INVERSE_MAX_BYTES / 8); expect(JSON.stringify(kept)).not.toMatch(/targetHistory|halal|private/);
  });
  it("leaves a card of an older app to the phone that made it", async () => {
    const id = await card(act("set_targets", { dayType: "both", kcal: 2100 })), row = kept[0], { written: _written, ...old } = row.inverse as Record<string, unknown>; void _written;
    row.inverse = old as typeof row.inverse; await on("b"); await expect(undo(id)).rejects.toThrow(UNDO_PHONE_ONLY_REASON);
    expect([isPhoneUndoable("set_targets", old), isPhoneUndoable("update_profile", { ...old, written: [] })]).toEqual([false, true]);
  });
});
