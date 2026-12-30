// @vitest-environment jsdom
// user_settings sync: sub-key/delta intents (W5b-2, W3), time-zone fill-only (D1 §6.4), and schedule edits (O4a).
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markAccountReady, type AccountHandle } from "@/lib/device/account";
import { resolveSlotTimes } from "@/lib/plan";
import { scheduleFieldsFromRow } from "@/lib/plan-schedule";
import { slotClocksFor } from "@/lib/shopping/coverage";
import { loadStore, saveStore, setOnScheduleEdit } from "@/lib/store";
import { startAccountSync } from "@/lib/sync/account-sync";
import { applyServerUserSettings } from "@/lib/sync/client";
import { allOps, appendOp, getMeta, getRow, putMeta, putOp, putRow } from "@/lib/sync/idb";
import { drainOutbox, USER_SETTINGS_KEY, type PushFn } from "@/lib/sync/outbox";
import { queueScheduleEdit } from "@/lib/sync/schedule-settings";
import {
  applyPulledUserSettings, captureTimeZone, establishEmptySettingsBaseline, selectAndFreezeSettings, settleUserSettings,
} from "@/lib/sync/settings";
import {
  BASELINE_KEY, HELD_INTENTS_KEY, foldEdit, foldQueued, mergeIntents, nextState, normalizeBaseline, payloadOf,
  type SettingsIntent,
} from "@/lib/sync/settings-intents";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import type { OpResult } from "@/lib/sync/types";
import type { Settings } from "@/lib/types";
import { editSettings, freshSync } from "./_harness";

const OLD = { flags: ["no_gluten"], water: { unit: "ml" }, taste: { dislikes: ["t:soft"] } };
const CONF = { ...OLD, taste: { dislikes: ["t:soft", "t:bitter"] } };
const OZ = { ...OLD, water: { unit: "oz" } };
const [HOME, HERE] = ["Europe/Lisbon", "America/Denver"];
const [f, p] = [foldEdit, payloadOf];

describe("settings intent algebra (W5b-2, W3)", () => {
  it("records diet_prefs sub-keys and taste/cuisines/companions_hidden deltas, respecting 6/50 caps", () => {
    const [w] = f({ diet_prefs: OLD }, [], { diet_prefs: OZ });
    expect(w).toEqual({ key: "diet_prefs", value: OZ, sub: ["water"] });
    expect(p({ diet_prefs: CONF, rev: 4 }, [w]).diet_prefs).toEqual({ ...CONF, water: { unit: "oz" } });
    const remTaste = { ...OLD, taste: { dislikes: ["t:sour"] } };
    const [t] = f({ diet_prefs: OLD }, [], { diet_prefs: remTaste });
    expect(t).toEqual({ key: "diet_prefs", value: remTaste, sub: ["taste"], delta: { add: ["t:sour"], remove: ["t:soft"] } });
    expect(p({ diet_prefs: CONF }, [t]).diet_prefs).toEqual({ ...OLD, taste: { dislikes: ["t:bitter", "t:sour"] } });

    const [c] = f({ cuisines: ["italian", "korean"] }, [], { cuisines: ["italian", "korean", "african"] });
    expect(p({ cuisines: ["italian", "japanese"] }, [c]).cuisines).toEqual(["italian", "japanese", "african"]);
    const [cr] = f({ cuisines: ["italian", "korean"] }, [], { cuisines: ["korean"] });
    expect(p({ cuisines: ["italian", "korean", "japanese"] }, [cr]).cuisines).toEqual(["korean", "japanese"]);
    const [hid] = f({ companions_hidden: ["dragon"] }, [], { companions_hidden: ["dragon", "sprout"] });
    expect(p({ companions_hidden: ["dragon", "peapod"] }, [hid]).companions_hidden).toEqual(["dragon", "peapod", "sprout"]);
    const [both] = f({ companions_hidden: ["sprout"] }, f({}, [], { companions_hidden: ["sprout"] }), { companions_hidden: [] });
    expect(both.delta).toEqual({ add: [], remove: ["sprout"] });
    expect(p({ companions_hidden: ["peapod", "sprout"] }, [both]).companions_hidden).toEqual(["peapod"]);

    const full = ["american", "italian", "korean", "chinese", "japanese"];
    expect(p({ cuisines: full }, f({ cuisines: [] }, [], { cuisines: ["african", "caribbean"] })).cuisines).toEqual([...full, "african"]);
    const six = [...full, "african"], [early] = f({}, [], { cuisines: ["caribbean"] });
    expect(p({ cuisines: six }, [early]).cuisines).toEqual([...six.slice(1), "caribbean"]);
    expect(p({ cuisines: [...six.slice(1), "caribbean"] }, [early]).cuisines).toEqual([...six.slice(1), "caribbean"]);
    // One of the picks is already among the oldest saved: it stays, the other still goes in, and a replay changes nothing.
    const both6 = f({}, [], { cuisines: ["american", "caribbean"] }), kept = ["american", "korean", "chinese", "japanese", "african", "caribbean"];
    expect(p({ cuisines: six }, both6).cuisines).toEqual(kept);
    expect(p({ cuisines: kept }, both6).cuisines).toEqual(kept);
    // A pick made before the first pull keeps its mark when a later tap joins it.
    expect(p({ cuisines: six }, f({ cuisines: ["caribbean"] }, [early], { cuisines: ["caribbean", "thai"] })).cuisines).toEqual([...six.slice(2), "caribbean", "thai"]);
    // A phone that had the list never takes off a cuisine that nobody removed.
    expect(p({ cuisines: six }, f({ cuisines: full }, [], { cuisines: [...full, "caribbean"] })).cuisines).toEqual(six);
    const fifty = Array.from({ length: 50 }, (_, i) => `f:food ${i}`);
    const tCap = f({ diet_prefs: OLD }, [], { diet_prefs: { ...OLD, taste: { dislikes: ["t:soft", "t:sour"] } } });
    expect((p({ diet_prefs: { taste: { dislikes: fifty } } }, tCap).diet_prefs as typeof OLD).taste.dislikes).toEqual(fifty);
  });
  it("composes deltas/sub-keys, upgrades legacy intents, keeps null/whole/malformed rules, and refolds queued payloads", () => {
    expect(f({ cuisines: ["italian", "korean"] }, f({ cuisines: ["italian"] }, [],
      { cuisines: ["italian", "korean"] }), { cuisines: ["italian"] })[0].delta).toEqual({ add: [], remove: ["korean"] });
    expect(mergeIntents([{ key: "cuisines", value: ["korean"], delta: { add: ["korean"], remove: ["italian"] } }],
      [{ key: "cuisines", value: ["korean", "african"], delta: { add: ["african"], remove: [] } }])[0].delta)
      .toEqual({ add: ["korean", "african"], remove: ["italian"] });
    const second = { ...OZ, flags: [] };
    expect(f({ diet_prefs: OZ }, f({ diet_prefs: OLD }, [], { diet_prefs: OZ }), { diet_prefs: second }))
      .toEqual([{ key: "diet_prefs", value: second, sub: ["water", "flags"], flags: { add: [], remove: ["no_gluten"] } }]);
    const merged = mergeIntents([{ key: "diet_prefs", value: OZ, sub: ["water"] }],
      [{ key: "diet_prefs", value: second, sub: ["flags"] }]);
    expect(p({ diet_prefs: CONF }, merged).diet_prefs).toEqual({ ...CONF, water: { unit: "oz" }, flags: [] });

    expect(normalizeBaseline({ row: { diet_prefs: OLD, cuisines: ["italian"] }, rev: 3, generation: 1, sent: null,
      intents: [{ key: "diet_prefs", value: OZ }, { key: "cuisines", value: ["italian", "korean"] }] })?.intents)
      .toEqual([{ key: "diet_prefs", value: OZ, sub: ["water"] },
        { key: "cuisines", value: ["italian", "korean"], delta: { add: ["korean"], remove: [] } }]);
    for (const intents of [[{ key: "diet_prefs", value: OZ }], [{ key: "diet_prefs", value: OZ, sub: ["water"] }]]) {
      const next = nextState({ row: { diet_prefs: OLD }, rev: 3, generation: 1, intents: [], sent: "o1" },
        { op_id: "o1", base_rev: 3, payload: {}, generation: 1, intents } as never,
        { status: "conflict", row: { diet_prefs: CONF, rev: 4 }, rev: 4 }, []);
      expect(p(next.row, next.intents).diet_prefs).toEqual({ ...CONF, water: { unit: "oz" } });
    }
    const [sub] = f({ diet_prefs: OLD }, [], { diet_prefs: { flags: ["no_gluten"], taste: OLD.taste, widget: { ring: "p" } } });
    expect(sub.sub?.sort()).toEqual(["water", "widget"]);
    expect(p({ diet_prefs: CONF }, [sub]).diet_prefs).toEqual({ flags: ["no_gluten"], taste: CONF.taste, widget: { ring: "p" } });
    // A cleared diet takes off what this phone showed, and nothing that another phone saved.
    const cleared = f({ diet_prefs: { ...OLD, flags: ["vegan"] } }, [], { diet_prefs: null });
    expect(p({ diet_prefs: { flags: ["vegan", "halal"], taste: CONF.taste } }, cleared).diet_prefs)
      .toEqual({ flags: ["halal"], taste: { dislikes: ["t:bitter"] } });
    // The first diet is saved in full, and beside one that another phone saved first.
    const first = f({ diet_prefs: null }, [], { diet_prefs: OLD });
    expect(p({ diet_prefs: null }, first).diet_prefs).toEqual(OLD);
    expect(p({ diet_prefs: { flags: ["halal"], text: "No ham" } }, first).diet_prefs).toEqual({ ...OLD, flags: ["halal", "no_gluten"], text: "No ham" });
    expect(f({ slot_times: { a: "08:00" } }, [], { slot_times: { a: "09:00" } }))
      .toEqual([{ key: "slot_times", value: { a: "09:00" } }]);
    const whole: SettingsIntent = { key: "diet_prefs", value: OLD };
    expect(p({ diet_prefs: CONF }, [whole]).diet_prefs).toEqual(OLD);
    expect(mergeIntents([whole], [{ key: "diet_prefs", value: CONF, sub: ["taste"] }])).toEqual([{ key: "diet_prefs", value: CONF }]);
    expect(p({ diet_prefs: null }, [{ key: "diet_prefs", value: OLD, sub: ["water"] }]).diet_prefs).toEqual({ water: { unit: "ml" } });
    expect(normalizeBaseline({ row: {}, rev: 1, generation: 1, sent: null,
      intents: [{ key: "diet_prefs", value: OLD, sub: [1] }, { key: "cuisines", value: ["korean"], delta: { add: [2] } }] })?.intents)
      .toEqual([...first, { key: "cuisines", value: ["korean"], delta: { add: ["korean"], remove: [] } }]);
    expect(normalizeBaseline({ row: {}, rev: 1, generation: 1, sent: null,
      intents: [{ key: "diet_prefs", value: OLD, sub: ["flags"], flags: { add: [2] } }] })?.intents).toEqual(first);

    const base = { cuisines: ["italian"], diet_prefs: OLD };
    const intents = f(base, [], { cuisines: ["italian", "korean"], diet_prefs: OZ });
    const readd = f({ cuisines: [] }, f(base, [], { cuisines: [] }), { cuisines: ["italian"] });
    const restored = f({ diet_prefs: null }, f(base, [], { diet_prefs: null }), { diet_prefs: OLD });
    expect(p(base, restored).diet_prefs).toEqual(OLD);
    expect([foldQueued(base, intents, p(base, intents)), foldQueued(base, readd, p(base, readd)),
      foldQueued(base, restored, p(base, restored)), foldQueued(base, [], { cuisines: ["korean"] })])
      .toEqual([intents, readd, restored,
        [{ key: "cuisines", value: ["korean"], delta: { add: ["korean"], remove: ["italian"] } }]]);
  });
});

describe("on the phone: pending edits, confirm, time zone & schedule", () => {
  let h: AccountHandle;
  const reset = async (seed = false) => {
    h = await freshSync({ store: true, clearStorage: true });
    if (seed) await applyPulledUserSettings(h, { rev: 3, diet_prefs: OLD, cuisines: ["italian"] }, 3);
  };
  const edit = (fn: (row: Record<string, unknown>) => Record<string, unknown>, merge = false) => editSettings(h, fn, merge);
  const editWater = (unit: string) => edit((r) => ({ diet_prefs: { ...(r.diet_prefs as object), water: { unit } } }));
  const ops = async () => (await allOps(h)).filter((o) => o.entity === "user_settings");
  const mirror = async () => (await getRow(h, "user_settings", USER_SETTINGS_KEY)) as Record<string, unknown>;
  const payloads = async () => (await allOps(h)).map((o) => o.payload as Record<string, unknown>);
  const srv = (patch: Record<string, unknown>) => applyServerUserSettings(h, patch);
  const toKg = () => edit(() => ({ weight_unit: "kg" }), true);
  const olderBuild = (payload: Record<string, unknown>) => appendOp(h, { op_id: crypto.randomUUID(),
    entity: "user_settings", entity_id: USER_SETTINGS_KEY, kind: "update", base_rev: 3, payload, client_ts: new Date().toISOString() });
  const refused = (row: Record<string, unknown>): PushFn => async (list) => ({
    results: list.map((o) => ({ op_id: o.op_id, status: "conflict", current: row, current_rev: row.rev }) as unknown as OpResult),
  }) as Awaited<ReturnType<PushFn>>;
  const editLocal = (patch: Partial<Settings>, opts: { silent?: boolean } = {}) => {
    const store = loadStore(); const settings = { ...store.settings, ...patch };
    saveStore({ ...store, settings }, opts); return settings;
  };
  beforeEach(() => reset());
  afterEach(() => setOnScheduleEdit(null));

  it("keeps confirmed chips/cuisines across queued edits, conflicts, re-adds and older builds", async () => {
    await reset(true); await editWater("oz");
    expect(await srv({ rev: 4, diet_prefs: CONF, cuisines: ["italian", "korean"] })).toBe(true);
    const merged = { diet_prefs: { ...CONF, water: { unit: "oz" } }, cuisines: ["italian", "korean"] };
    expect([await mirror(), (await ops())[0], loadStore().settings.cuisines])
      .toMatchObject([merged, { base_rev: 4, payload: merged }, ["italian", "korean"]]);

    await reset(true); await editWater("oz"); const { op } = await selectAndFreezeSettings(h, Date.now() + 1);
    await settleUserSettings(h, op, { status: "conflict", row: { rev: 4, diet_prefs: CONF }, rev: 4 });
    expect((await ops())[0]).toMatchObject({ base_rev: 4, payload: { diet_prefs: { ...CONF, water: { unit: "oz" } } } });

    await reset(true); await edit(() => ({ cuisines: ["italian", "korean"] })); await edit(() => ({ country_code: "US" }));
    expect((await ops())[0].intents).toEqual(expect.arrayContaining([
      { key: "cuisines", value: ["italian", "korean"], delta: { add: ["korean"], remove: [] } }]));
    await srv({ rev: 4, diet_prefs: OLD, cuisines: ["italian", "japanese"] });
    expect((await ops())[0]).toMatchObject({ base_rev: 4, payload: { cuisines: ["italian", "japanese", "korean"], country_code: "US" } });

    await reset(true); await edit(() => ({ cuisines: [] })); await srv({ rev: 4, diet_prefs: OLD, cuisines: ["italian", "korean"] });
    expect((await ops())[0].payload.cuisines).toEqual(["korean"]);
    await edit(() => ({ cuisines: ["korean", "italian"] })); await srv({ rev: 5, diet_prefs: OLD, cuisines: [] });
    expect((await ops())[0].payload.cuisines).toEqual(["italian"]);

    await reset(true); await edit(() => ({ cuisines: [] })); await edit(() => ({ cuisines: ["italian"] }));
    await edit(() => ({ country_code: "US" })); await srv({ rev: 4, diet_prefs: OLD, cuisines: [] });
    expect((await ops())[0].payload).toMatchObject({ cuisines: ["italian"], country_code: "US" });
  });
  it("upgrades or holds frozen older-build intents and ignores stale/rev-less server rows", async () => {
    await reset(true); await editWater("oz"); const f1 = await selectAndFreezeSettings(h, Date.now() + 1);
    await putOp(h, { ...f1.op!, intents: [{ key: "diet_prefs", value: OZ }] });
    await srv({ rev: 4, diet_prefs: CONF, cuisines: ["italian"] });
    const [frozen] = await ops(); expect(frozen.intents).toEqual([{ key: "diet_prefs", value: OZ, sub: ["water"] }]);
    await settleUserSettings(h, frozen, { status: "conflict", row: { rev: 4, diet_prefs: CONF }, rev: 4 });
    expect((await ops())[0]).toMatchObject({ base_rev: 4, payload: { diet_prefs: { ...CONF, water: { unit: "oz" } } } });

    await reset(true); await editWater("oz"); await edit(() => ({ cuisines: ["italian", "korean"] }));
    const f2 = await selectAndFreezeSettings(h, Date.now() + 1);
    await putOp(h, { ...f2.op!, intents: [{ key: "diet_prefs", value: { ...OZ, taste: { dislikes: [] } } },
      { key: "cuisines", value: ["italian", "korean"] }] });
    await putMeta(h, BASELINE_KEY, { ...(await getMeta<{ row: object }>(h, BASELINE_KEY)),
      row: { diet_prefs: OLD, cuisines: ["italian"] }, rev: 4 });
    await srv({ rev: 5, diet_prefs: CONF, cuisines: ["italian", "japanese"] });
    expect((await getMeta<{ key: string }[]>(h, HELD_INTENTS_KEY))?.map((i) => i.key)).toEqual(["diet_prefs.taste", "cuisines"]);
    expect((await ops())[0].payload).not.toHaveProperty("cuisines");
    expect((await ops())[0].payload.diet_prefs).not.toHaveProperty("taste");
    expect((await ops())[0].payload.diet_prefs).toMatchObject({ water: { unit: "oz" } });

    await reset();
    await srv({ rev: 5, diet_prefs: CONF }); await srv({ rev: 4, diet_prefs: OLD });
    expect(await srv({ diet_prefs: OLD })).toBe(false);
    expect(await mirror()).toMatchObject({ diet_prefs: CONF });
  });
  it.each<[string, () => Promise<void>, boolean]>([
    ["first pull", async () => {
      await captureTimeZone(h, HERE); await toKg();
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 4 });
    }, true],
    ["later pull", async () => {
      await srv({ time_zone: null, weight_unit: "lb", rev: 4 });
      await captureTimeZone(h, HERE); await toKg();
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 5 });
    }, true],
    ["refused push", async () => {
      const s = { time_zone: HOME, weight_unit: "lb", rev: 5 };
      await srv({ time_zone: null, weight_unit: "lb", rev: 4 });
      await captureTimeZone(h, HERE); await toKg();
      await drainOutbox(h, refused(s)); await srv(s);
    }, true],
    ["in-flight capture", async () => {
      const s = { time_zone: HOME, weight_unit: "lb", rev: 5 };
      await srv({ time_zone: null, weight_unit: "lb", rev: 4 });
      await captureTimeZone(h, HERE);
      const { op } = await selectAndFreezeSettings(h, Date.now());
      await toKg(); await srv(s);
      await drainOutbox(h, async (l) => {
        expect(l.map((x) => x.op_id)).toEqual([op!.op_id]);
        return refused(s)(l);
      });
    }, false],
    ["whole-profile save", async () => {
      await srv({ time_zone: null, weight_unit: "lb", rev: 4 });
      await captureTimeZone(h, HERE);
      await edit((r) => ({ ...settingsProfileToRow({ ...settingsProfileFromRow(r), weightUnit: "kg" }) }), true);
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 5 });
    }, false],
    ["older build no baseline", async () => {
      await olderBuild({ weight_unit: "kg" });
      await captureTimeZone(h, HERE);
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 4 });
    }, false],
    ["older build null zone", async () => {
      await olderBuild({ time_zone: null, weight_unit: "kg" });
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 4 });
    }, true],
    ["older build blank zone", async () => {
      await olderBuild({ time_zone: "  ", weight_unit: "kg" });
      await srv({ time_zone: HOME, weight_unit: "lb", rev: 4 });
    }, true],
    ["empty baseline then refusal", async () => {
      await olderBuild({ time_zone: null, weight_unit: "kg" });
      expect(await establishEmptySettingsBaseline(h)).toBe(true);
      await drainOutbox(h, refused({ time_zone: HOME, weight_unit: "lb", rev: 4 }));
    }, false],
  ])("saved zone wins on %s (D1 §6.4)", async (_label, act, checkStore) => {
    await act();
    expect(await mirror()).toMatchObject({ time_zone: HOME, weight_unit: "kg" });
    expect(await payloads()).toHaveLength(1);
    expect((await payloads())[0]).toMatchObject({ time_zone: HOME, weight_unit: "kg" });
    if (checkStore) expect(loadStore().settings.timeZone).toBe(HOME);
  });
  it("drops zone-only captures, handles races, fills empty zones, and sends explicit user zones", async () => {
    const cases: Array<() => Promise<void>> = [
      async () => { await captureTimeZone(h, HERE); await srv({ time_zone: HOME, rev: 4 }); },
      async () => {
        await srv({ time_zone: null, rev: 4 }); await captureTimeZone(h, HERE);
        await drainOutbox(h, refused({ time_zone: HOME, rev: 5 }));
      },
      async () => { await olderBuild({ time_zone: null }); await srv({ time_zone: HOME, rev: 4 }); },
    ];
    for (const run of cases) { await reset(); await run(); expect([await allOps(h), (await mirror()).time_zone]).toEqual([[], HOME]); }
    await reset(); const [cap] = await Promise.all([captureTimeZone(h, HERE), srv({ time_zone: HOME, rev: 4 })]);
    expect([(await mirror()).time_zone, loadStore().settings.timeZone, cap ? await allOps(h) : []]).toEqual([HOME, HOME, []]);
    await reset(); await olderBuild({ time_zone: "Asia/Tokyo", weight_unit: "kg" });
    await srv({ time_zone: HOME, weight_unit: "lb", rev: 4 });
    expect(await payloads()).toEqual([{ time_zone: "Asia/Tokyo", weight_unit: "kg" }]);
    await reset(); await captureTimeZone(h, HERE); await srv({ time_zone: null, weight_unit: "lb", rev: 4 });
    expect(await payloads()).toEqual([{ time_zone: HERE, weight_unit: "lb" }]);
    await drainOutbox(h, refused({ time_zone: " ", weight_unit: "st", rev: 5 }));
    expect(await payloads()).toEqual([{ time_zone: HERE, weight_unit: "st" }]);
    await reset(); await srv({ time_zone: null, rev: 4 }); await captureTimeZone(h, HERE);
    await edit(() => ({ time_zone: "Asia/Tokyo" }), true); await srv({ time_zone: HOME, rev: 5 });
    expect(await payloads()).toEqual([{ time_zone: "Asia/Tokyo" }]);
  });
  it("queues schedule edits alone, keeps known rows, fires hook non-silently, and preserves order (O4a)", async () => {
    await queueScheduleEdit(h, { slotTimes: { "meal-2": "08:30" }, shiftMinutes: 60 });
    expect(await ops()).toMatchObject([{
      entity_id: USER_SETTINGS_KEY, payload: { slot_times: { "meal-2": "08:30" }, shift_minutes: 60 },
    }]);
    expect(await mirror()).toMatchObject({ slot_times: { "meal-2": "08:30" }, shift_minutes: 60 });
    await reset(); await putRow(h, "user_settings", USER_SETTINGS_KEY, { rev: 4, meals_per_day: 4, slot_times: {}, shift_minutes: 0 });
    await queueScheduleEdit(h, { slotTimes: {}, shiftMinutes: -30 });
    expect((await ops())[0].payload).toMatchObject({ meals_per_day: 4, slot_times: {}, shift_minutes: -30 });
    await reset(); markAccountReady(h); const stop1 = startAccountSync(h, { run: async () => {} });
    const s = editLocal({ slotTimes: { "meal-2": "08:30" }, shiftMinutes: 60 });
    await vi.waitFor(async () => expect(await ops()).toHaveLength(1)); stop1();
    expect(resolveSlotTimes("rest", s).find((r) => r.slot === "meal-2")?.time).toBe("09:30");
    expect(slotClocksFor({ mealCount: 3, ...scheduleFieldsFromRow((await ops())[0].payload as Record<string, unknown>) })
      .find((r) => r.slotId === "meal-2")).toMatchObject({ time: "09:30", occasion: "breakfast" });
    const seen: Settings[] = []; setOnScheduleEdit((_o, v) => { seen.push(v); });
    editLocal({ mealsPerDay: 4 }); editLocal({ slotTimes: { "meal-1": "07:00" } }, { silent: true });
    expect(seen).toHaveLength(0); editLocal({ shiftMinutes: 30 }); editLocal({ slotTimes: { "meal-1": "07:15" } });
    expect(seen.map((r) => [r.shiftMinutes, r.slotTimes])).toEqual([[30, { "meal-1": "07:00" }], [30, { "meal-1": "07:15" }]]);
    setOnScheduleEdit(null); await reset(); markAccountReady(h);
    const calls: number[] = []; let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const stop2 = startAccountSync(h, { run: async () => {}, queueSchedule: async (_h, v) => {
      if (!calls.length) await gate; calls.push(v.shiftMinutes);
    } });
    editLocal({ shiftMinutes: 30 }); editLocal({ shiftMinutes: 45 }); release();
    await vi.waitFor(() => expect(calls).toEqual([30, 45])); stop2();
    editLocal({ shiftMinutes: 60 }); await Promise.resolve(); expect(calls).toEqual([30, 45]);
  });
});
