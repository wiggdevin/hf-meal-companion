import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { adoptLegacyDevice } from "@/lib/device/legacy-adoption";
import { __resetWeighInDrain, readPendingWeighIns, withWeighInLock } from "@/lib/health/weigh-in-client";
import { closeAllAccountDbs, getRow, putMeta } from "@/lib/sync/idb";
import { A, deferred, stubMemoryStorage, withLegacyDb } from "./_harness";

const seed = () => withLegacyDb(async (db) => {
  await db.put("plan_days", { local_date: "2026-09-01", user_id: A, rev: 3 }, "2026-09-01");
  await db.put("meta", [{ userId: A, request: { localDate: "2026-09-20", lb: 150, tz: "UTC" } }], "pending_weigh_ins");
}, true);

beforeEach(async () => {
  await closeAllAccountDbs(); unbindAccount(); globalThis.indexedDB = new IDBFactory();
  stubMemoryStorage(); __resetWeighInDrain();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("legacy adoption locks and failed checks", () => {
  it("keeps a weigh-in another writer parks while adoption merges the legacy one", async () => {
    await seed();
    const [a, gate] = [bindAccount(A), deferred<void>()];
    const writer = withWeighInLock(async () => {
      const before = await readPendingWeighIns(a);
      await gate.promise;
      await putMeta(a, "pending_weigh_ins", [...before, { userId: A, request: { localDate: "2026-09-21", lb: 151, tz: "UTC" } }]);
    });
    const adopting = adoptLegacyDevice(a);
    await new Promise((r) => setTimeout(r, 30));
    gate.resolve();
    await Promise.all([writer, adopting]);
    expect((await readPendingWeighIns(a)).map((e) => e.request.localDate).sort()).toEqual(["2026-09-20", "2026-09-21"]);
  });

  it("writes no adopted marker when the legacy check fails, so a later run copies owned rows", async () => {
    await seed();
    const [a, real] = [bindAccount(A), indexedDB.databases.bind(indexedDB)];
    const spy = vi.spyOn(indexedDB, "databases").mockRejectedValueOnce(new Error("busy"));
    await adoptLegacyDevice(a);
    expect(localStorage.getItem(`smc:device:legacy-adopted:${A}`)).toBeNull();
    spy.mockImplementation(real);
    await adoptLegacyDevice(a);
    expect(await getRow(a, "plan_days", "2026-09-01")).toMatchObject({ user_id: A });
  });
});
