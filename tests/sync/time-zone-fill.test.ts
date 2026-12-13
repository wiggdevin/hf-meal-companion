// @vitest-environment jsdom
/**
 * The zone this phone reports on its first open only FILLS an account with none (D1 §6.4). A zone the
 * server already holds wins however the two meet: a first pull, a later pull, a conflict, an older
 * build's queue. Each case also holds an unrelated edit, which must still be sent.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { __resetStoreCache, defaultStore, loadStore, saveStore } from "@/lib/store";
import { applyServerUserSettings } from "@/lib/sync/client";
import { allOps, appendOp, getRow } from "@/lib/sync/idb";
import { drainOutbox, mutateUserSettings, USER_SETTINGS_KEY, type PushFn } from "@/lib/sync/outbox";
import { captureTimeZone, establishEmptySettingsBaseline, selectAndFreezeSettings } from "@/lib/sync/settings";
import type { OpResult } from "@/lib/sync/types";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import { resetTestAccount } from "@/tests/helpers/account";

let h: AccountHandle;
const HOME = "Europe/Lisbon"; // what the account's first phone saved
const HERE = "America/Denver"; // what this second phone reports

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  __resetStoreCache();
  h = await resetTestAccount();
  saveStore(defaultStore());
});

const mirror = async () => (await getRow(h, "user_settings", USER_SETTINGS_KEY)) as Record<string, unknown>;
const payloads = async () => (await allOps(h)).map((op) => op.payload as Record<string, unknown>);

/** One local settings edit, writing the whole row back as every settings writer does. */
function edit(change: (row: Record<string, unknown>) => Record<string, unknown>) {
  return mutateUserSettings(h, (current) => {
    const row = { ...current, ...change(current) };
    const rev = typeof current.rev === "number" ? current.rev : null;
    return { row, result: undefined, op: { op_id: crypto.randomUUID(), entity: "user_settings",
      entity_id: USER_SETTINGS_KEY, kind: rev === null ? "create" : "update", base_rev: rev, payload: row,
      client_ts: new Date().toISOString() } };
  });
}
const toKilograms = () => edit(() => ({ weight_unit: "kg" }));

/** Sends what is due; the server answers with its own row. */
const refusedWith = (row: Record<string, unknown>): PushFn => async (ops) => ({
  results: ops.map((op) => ({ op_id: op.op_id, status: "conflict", current: row, current_rev: row.rev }) as unknown as OpResult),
}) as Awaited<ReturnType<PushFn>>;

async function expectHomeKept(): Promise<void> {
  expect(await mirror()).toMatchObject({ time_zone: HOME, weight_unit: "kg" });
  const sent = await payloads();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ time_zone: HOME, weight_unit: "kg" });
}

describe("a captured zone never replaces the one the account saved", () => {
  it("when the first pull on this phone brings the row", async () => {
    await captureTimeZone(h, HERE);
    await toKilograms();
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 4 });
    await expectHomeKept();
    expect(loadStore().settings.timeZone).toBe(HOME);
  });

  it("when a later pull brings a zone another phone saved since", async () => {
    await applyServerUserSettings(h, { time_zone: null, weight_unit: "lb", rev: 4 });
    await captureTimeZone(h, HERE);
    await toKilograms();
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 5 });
    await expectHomeKept();
    expect(loadStore().settings.timeZone).toBe(HOME);
  });

  it("when the server refuses the push with its own row", async () => {
    await applyServerUserSettings(h, { time_zone: null, weight_unit: "lb", rev: 4 });
    await captureTimeZone(h, HERE);
    await toKilograms();
    const server = { time_zone: HOME, weight_unit: "lb", rev: 5 };
    await drainOutbox(h, refusedWith(server));
    await expectHomeKept();
    await applyServerUserSettings(h, server); // the feed then carries the same row
    expect(loadStore().settings.timeZone).toBe(HOME);
  });

  it("when the capture is already on the wire as the pull lands", async () => {
    await applyServerUserSettings(h, { time_zone: null, weight_unit: "lb", rev: 4 });
    await captureTimeZone(h, HERE);
    const { op } = await selectAndFreezeSettings(h, Date.now());
    await toKilograms();
    const server = { time_zone: HOME, weight_unit: "lb", rev: 5 };
    await applyServerUserSettings(h, server);
    expect(await mirror()).toMatchObject({ time_zone: HOME, weight_unit: "kg" });
    await drainOutbox(h, async (ops) => {
      expect(ops.map((sent) => sent.op_id)).toEqual([op!.op_id]);
      return refusedWith(server)(ops);
    });
    await expectHomeKept();
  });

  it("when a whole-profile save on this phone restated the captured zone", async () => {
    await applyServerUserSettings(h, { time_zone: null, weight_unit: "lb", rev: 4 });
    await captureTimeZone(h, HERE);
    await edit((row) => ({ ...settingsProfileToRow({ ...settingsProfileFromRow(row), weightUnit: "kg" }) }));
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 5 });
    await expectHomeKept();
  });

  it("when an older build left a queued change with no known server row", async () => {
    await appendOp(h, { op_id: crypto.randomUUID(), entity: "user_settings", entity_id: USER_SETTINGS_KEY,
      kind: "update", base_rev: 3, payload: { weight_unit: "kg" }, client_ts: new Date().toISOString() });
    await captureTimeZone(h, HERE);
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 4 });
    await expectHomeKept();
  });

  it("and when the zone was all this phone had to say, nothing is left to send", async () => {
    await captureTimeZone(h, HERE);
    await applyServerUserSettings(h, { time_zone: HOME, rev: 4 });
    expect(await allOps(h)).toEqual([]);
    expect(await mirror()).toMatchObject({ time_zone: HOME });
  });

  it("nor when the push of the zone alone is refused", async () => {
    await applyServerUserSettings(h, { time_zone: null, rev: 4 });
    await captureTimeZone(h, HERE);
    await drainOutbox(h, refusedWith({ time_zone: HOME, rev: 5 }));
    expect(await allOps(h)).toEqual([]);
    expect(await mirror()).toMatchObject({ time_zone: HOME });
  });

  it("when the row lands while this phone is still deciding", async () => {
    const [captured] = await Promise.all([
      captureTimeZone(h, HERE), applyServerUserSettings(h, { time_zone: HOME, rev: 4 })]);
    expect(await mirror()).toMatchObject({ time_zone: HOME });
    expect(loadStore().settings.timeZone).toBe(HOME);
    expect(captured ? await allOps(h) : []).toEqual([]);
  });
});

/** A whole-row edit queued by a build that kept no record of the row it was made on. */
const olderBuild = (payload: Record<string, unknown>) => appendOp(h, { op_id: crypto.randomUUID(),
  entity: "user_settings", entity_id: USER_SETTINGS_KEY, kind: "update", base_rev: 3, payload,
  client_ts: new Date().toISOString() });

describe("an older build's whole row, with no baseline to tell an edit from an untouched column", () => {
  it.each([["null", null], ["blank", "  "]])("keeps the saved zone over its %s one, and sends the rest", async (_kind, empty) => {
    await olderBuild({ time_zone: empty, weight_unit: "kg" });
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 4 });
    await expectHomeKept();
    expect(loadStore().settings.timeZone).toBe(HOME);
  });

  it("and leaves nothing to send when the empty zone was all it had", async () => {
    await olderBuild({ time_zone: null });
    await applyServerUserSettings(h, { time_zone: HOME, rev: 4 });
    expect(await allOps(h)).toEqual([]);
    expect(await mirror()).toMatchObject({ time_zone: HOME });
  });

  it("also when the feed held no row yet and another device saved the first one", async () => {
    await olderBuild({ time_zone: null, weight_unit: "kg" });
    expect(await establishEmptySettingsBaseline(h)).toBe(true);
    await drainOutbox(h, refusedWith({ time_zone: HOME, weight_unit: "lb", rev: 4 }));
    await expectHomeKept();
  });

  it("but a zone it does name is the person's own, and goes out", async () => {
    await olderBuild({ time_zone: "Asia/Tokyo", weight_unit: "kg" });
    await applyServerUserSettings(h, { time_zone: HOME, weight_unit: "lb", rev: 4 });
    expect(await payloads()).toEqual([{ time_zone: "Asia/Tokyo", weight_unit: "kg" }]);
  });
});

describe("a zone the account lacks is still filled", () => {
  it("over a pull and a refusal that name none", async () => {
    await captureTimeZone(h, HERE);
    await applyServerUserSettings(h, { time_zone: null, weight_unit: "lb", rev: 4 });
    expect(await payloads()).toEqual([{ time_zone: HERE, weight_unit: "lb" }]);
    await drainOutbox(h, refusedWith({ time_zone: " ", weight_unit: "st", rev: 5 }));
    expect(await payloads()).toEqual([{ time_zone: HERE, weight_unit: "st" }]);
  });

  it("and a zone the person sets afterwards is an edit like any other", async () => {
    await applyServerUserSettings(h, { time_zone: null, rev: 4 });
    await captureTimeZone(h, HERE);
    await edit(() => ({ time_zone: "Asia/Tokyo" }));
    await applyServerUserSettings(h, { time_zone: HOME, rev: 5 });
    expect(await payloads()).toEqual([{ time_zone: "Asia/Tokyo" }]);
  });
});
