/** Browser time-zone capture and sync contract tests. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { defaultStore, loadStore, saveStoreFor } from "@/lib/store";
import { applyServerUserSettings } from "@/lib/sync/client";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { captureTimeZone, resolvedTimeZone } from "@/lib/sync/settings";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import { resetTestAccount } from "@/tests/helpers/account";

describe("browser time-zone capture and sync", () => {
  let h: AccountHandle;
  const reset = async () => {
    globalThis.indexedDB = new IDBFactory();
    h = await resetTestAccount();
    saveStoreFor(h, defaultStore(), { silent: true });
  };
  beforeEach(reset);

  it("queues one zone intent, preserves existing choice, treats blank as unset, and syncs store", async () => {
    expect(await captureTimeZone(h, "Europe/Lisbon")).toBe(true);
    expect((await allOps(h))[0])
      .toMatchObject({ entity: "user_settings", entity_id: USER_SETTINGS_KEY, payload: { time_zone: "Europe/Lisbon" } });
    expect([await getRow(h, "user_settings", USER_SETTINGS_KEY), await captureTimeZone(h, "Europe/Lisbon"), (await allOps(h)).length])
      .toEqual([expect.objectContaining({ time_zone: "Europe/Lisbon" }), false, 1]);
    await reset();
    await putRow(h, "user_settings", USER_SETTINGS_KEY, { time_zone: "Europe/Lisbon", rev: 4 });
    expect([await captureTimeZone(h, "America/Denver"), (await allOps(h)).length, await getRow(h, "user_settings", USER_SETTINGS_KEY)])
      .toEqual([false, 0, expect.objectContaining({ time_zone: "Europe/Lisbon" })]);
    await putRow(h, "user_settings", USER_SETTINGS_KEY, { time_zone: "   ", rev: 4 });
    expect([await captureTimeZone(h, "Asia/Tokyo"), (await allOps(h))[0].payload]).toEqual([true, { time_zone: "Asia/Tokyo" }]);
    const zone = resolvedTimeZone();
    await reset();
    expect([typeof zone, zone.length > 0, zone !== "America/New_York", loadStore().settings.timeZone])
      .toEqual(["string", true, true, undefined]);
    await applyServerUserSettings(h, { time_zone: "Europe/Lisbon", rev: 4 });
    expect(loadStore().settings.timeZone).toBe("Europe/Lisbon");
    await applyServerUserSettings(h, { time_zone: null, rev: 5 });
    expect(loadStore().settings.timeZone).toBeNull();
    await captureTimeZone(h, "Europe/Lisbon");
    expect(loadStore().settings.timeZone).toBe("Europe/Lisbon");
    await applyServerUserSettings(h, { time_zone: null, rev: 6 });
    expect(loadStore().settings.timeZone).toBe("Europe/Lisbon");
    expect(settingsProfileToRow({ ...settingsProfileFromRow({ time_zone: null }), timeZone: "Europe/Lisbon" }))
      .toMatchObject({ time_zone: "Europe/Lisbon" });
    expect(settingsProfileFromRow({ time_zone: "Europe/Lisbon" }).timeZone).toBe("Europe/Lisbon");
  });
});
