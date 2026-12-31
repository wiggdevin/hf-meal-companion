// @vitest-environment jsdom
// JG-024: Undo of a coach weigh-in keeps a weight the person logged after it.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogWeight, undoLogWeight } from "@/lib/coach/apply-body";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns, readPendingWeighIns } from "@/lib/health/weigh-in-client";
import { LB_PER_KG, lbToKg } from "@/lib/health/units";
import { __resetStoreCache, defaultStore, getDay, saveStore, updateDay } from "@/lib/store";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { cancelPendingTargetRevision, readPendingTargetRevisions } from "@/lib/targets/client";
import { saveMorningWeight } from "@/lib/today/water-and-weight";
import type { Settings } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { expectAppliedToken, stubLocalStorage } from "./_w4c1_helpers";

vi.mock("@/lib/targets/client", async (load) => {
  const real = await load<typeof import("@/lib/targets/client")>();
  return { ...real, cancelPendingTargetRevision: vi.fn(real.cancelPendingTargetRevision) };
});

const DATE = "2026-09-19";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const LEFT_ALONE = "Your weight has changed since, so Undo left it alone.", KEPT = "Weight kept — log the right weight to replace it";
const WRONG_KG = 85, RIGHT_KG = 58.1;
const server = { online: true, answers: true, refuses: 0, refusesOnce: false, weights: new Map<string, number>(), deletes: 0, old: false, beforeWrite: null as null | (() => Promise<void>) };
const changed = () => Response.json({ error: "weight_changed", message: "Your weight has changed since." }, { status: 409 });
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!server.online) throw new TypeError("Failed to fetch");
  const wait = server.beforeWrite; server.beforeWrite = null; await wait?.();
  if (server.refuses) {
    const status = server.refuses;
    if (server.refusesOnce) server.refuses = 0;
    return Response.json({ error: "refused" }, { status });
  }
  if (init?.method === "DELETE") {
    server.deletes += 1;
    const asked = new URL(String(input), "http://x").searchParams, now = server.weights.get(asked.get("date")!);
    if (asked.has("lb") && now !== undefined && now !== Number(asked.get("lb"))) return changed();
    if (!server.answers) { server.weights.delete(DATE); throw new TypeError("Failed to fetch"); }
    return new Response(null, { status: server.weights.delete(new URL(String(input), "http://x").searchParams.get("date")!) ? 204 : 404 });
  }
  const { localDate, lb, over } = JSON.parse(String(init?.body)) as { localDate: string; lb: number; over?: (number | null)[] };
  if (over && !over.includes(server.weights.get(localDate) ?? null)) return changed();
  const was = server.weights.get(localDate);
  server.weights.set(localDate, lb);
  return Response.json({ kg: lb / LB_PER_KG, sampleId: "s", ...(over || server.old ? {} : { replacedKg: was === undefined ? null : lbToKg(was) }) });
}) as typeof fetch;

let n = 0;
/** The token as the chat keeps it (JSON), so nothing here depends on a live object. */
async function log(kg: number, more: object = {}) {
  const token = expectAppliedToken(await applyLogWeight(
    { kind: "log_weight", actionId: `w-${n += 1}`, flagged: [], date: DATE, kg }, { tz: "UTC", fetchImpl, ...more }), "log_weight");
  return { ...(JSON.parse(JSON.stringify(token)) as typeof token), fetchImpl };
}
const held = () => ({ phone: getDay(DATE)?.weightLb ?? null, server: server.weights.get(DATE) ?? null });
const both = (lb: number | null) => ({ phone: lb, server: lb });

beforeEach(async () => {
  await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  stubLocalStorage(); __resetStoreCache(); __resetWeighInDrain();
  Object.assign(server, { online: true, answers: true, refuses: 0, refusesOnce: false, weights: new Map(), deletes: 0, old: false, beforeWrite: null });
});
afterEach(() => { vi.restoreAllMocks(); });
const waiting = async () => ({ weights: (await readPendingWeighIns(accountHandle())).map((e) => e.request.lb),
  targets: (await readPendingTargetRevisions(accountHandle())).map((e) => e.requestId) });
const withProfile = () => saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, sex: "female", birthYear: 1992, heightCm: 165, weightKg: 58,
  activityLevel: "moderate", goal: "maintain", trainingWeekdays: [1, 3, 5] } as Settings });
/** The connection is back and the app sends what waits. */
const reconnect = async () => { server.online = true; await drainWeighIns(accountHandle(), { fetchImpl }); };

describe("Undo of a coach weigh-in", () => {
  it("keeps the correction logged after the wrong weight", async () => {
    const wrong = await log(WRONG_KG);
    await log(RIGHT_KG);
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
    expect(server.deletes).toBe(0);
  });

  it("does not bring back the morning's weight over the correction", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const wrong = await log(WRONG_KG);
    await log(RIGHT_KG);
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it("still undoes the newest weigh-in first and the one before it next", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const first = await log(WRONG_KG), second = await log(RIGHT_KG);
    await undoLogWeight(second);
    expect(held()).toEqual(both(WRONG_KG * LB_PER_KG));
    await undoLogWeight(first);
    expect(held()).toEqual(both(129));
    await undoLogWeight(first); // A second try at the same Undo is not a later change.
    expect(held()).toEqual(both(129));
  });

  it("undoes a card saved before the token kept its weight", async () => {
    await undoLogWeight({ ...await log(WRONG_KG), lb: undefined });
    expect(held()).toEqual(both(null));
  });

  it.each([["no earlier weight", null], ["an earlier weight", 129]])("keeps a weight logged while the Undo request is on its way, with %s", async (_label, earlier) => {
    if (earlier !== null) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
    const wrong = await log(WRONG_KG);
    server.beforeWrite = async () => { await log(RIGHT_KG); };
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it("sends a correction logged offline once the phone is back, whatever Undo was tapped meanwhile", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const wrong = await log(WRONG_KG);
    server.online = false;
    await log(RIGHT_KG);
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    server.online = true;
    const h = await resume();
    expect(await drainWeighIns(h, { fetchImpl })).toEqual({ posted: 1, pending: 0 });
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it.each([["no earlier weight", null], ["an earlier weight", 129]])("changes nothing without a connection, with %s", async (_label, earlier) => {
    withProfile();
    if (earlier !== null) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
    server.online = false;
    const token = await log(RIGHT_KG), before = await waiting();
    expect(before).toEqual({ weights: [RIGHT_KG * LB_PER_KG], targets: [expect.any(String)] });
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    expect(await waiting()).toEqual(before);
    await reconnect();
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it("keeps the logged weight on the server too when the connection drops before Undo", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const token = await log(RIGHT_KG);
    server.online = false;
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    await reconnect();
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
    await undoLogWeight(token); // With a connection the same Undo works.
    expect(held()).toEqual(both(129));
  });

  it.each([["no earlier weight", null], ["an earlier weight", 129]])("queues nothing when the phone is offline, so a correction from another phone stays, with %s", async (_label, earlier) => {
    if (earlier !== null) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
    const token = await log(WRONG_KG);
    server.online = false;
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    expect((await waiting()).weights).toEqual([]);
    offline.mockRestore();
    server.weights.set(DATE, RIGHT_KG * LB_PER_KG); // The other phone corrects it.
    await reconnect();
    expect(held()).toEqual({ phone: WRONG_KG * LB_PER_KG, server: RIGHT_KG * LB_PER_KG });
  });

  it("drops the targets that wait for the removed weight, also when a later weight stops the Undo", async () => {
    withProfile();
    server.online = false;
    const wrong = await log(WRONG_KG);
    server.online = true;
    await drainWeighIns(accountHandle(), { fetchImpl });
    server.beforeWrite = async () => { updateDay(DATE, { weightLb: RIGHT_KG * LB_PER_KG }); };
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    expect((await waiting()).targets).toEqual([]);
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it("keeps the targets that wait when the answer to the Undo is lost", async () => {
    withProfile();
    server.online = false;
    const token = await log(RIGHT_KG);
    await reconnect(); server.answers = false;
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    expect((await waiting()).targets).toEqual([(token as { targetRequestId?: string }).targetRequestId]);
  });

  it.each([[401, null], [429, null], [401, 129], [429, 129]])("queues nothing after the server refused the Undo with %s, with %s before", async (status, earlier) => {
    if (earlier !== null) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
    const token = await log(WRONG_KG);
    server.weights.set(DATE, RIGHT_KG * LB_PER_KG); // The other phone corrects it.
    server.refuses = status;
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    server.refuses = 0;
    expect((await waiting()).weights).toEqual([]);
    await reconnect();
    expect(held()).toEqual({ phone: WRONG_KG * LB_PER_KG, server: RIGHT_KG * LB_PER_KG });
  });

  it("still undoes when the server refused only the first request", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const token = await log(WRONG_KG);
    server.refuses = 429; server.refusesOnce = true;
    await undoLogWeight(token);
    expect(held()).toEqual(both(129));
    expect((await waiting()).weights).toEqual([]);
  });

  it("keeps the earlier weight in the queue when they log it again during a refused Undo", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const wrong = await log(WRONG_KG);
    server.refuses = 429;
    server.beforeWrite = async () => { await saveMorningWeight(DATE, 129, () => {}, { tz: "UTC", fetchImpl }); };
    await expect(undoLogWeight(wrong)).rejects.toThrow(KEPT);
    server.refuses = 0;
    await reconnect();
    expect(held()).toEqual(both(129));
  });

  it("queues nothing when the server says that another account is signed in", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const wrong = await log(WRONG_KG);
    const mismatch = (async () => Response.json({ error: "account_mismatch" }, { status: 409 })) as unknown as typeof fetch;
    await expect(undoLogWeight({ ...wrong, fetchImpl: mismatch })).rejects.toThrow();
    await resume();
    expect((await waiting()).weights).toEqual([]);
  });

  it("puts the weight back on the server when another sync sent the earlier one and lost its answer", async () => {
    updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
    const wrong = await log(WRONG_KG);
    let other: Promise<unknown> | undefined;
    const lost = (async (_url: unknown, init?: RequestInit) => {
      await new Promise((done) => setTimeout(done, 30));
      server.weights.set(DATE, (JSON.parse(String(init?.body)) as { lb: number }).lb);
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    server.refuses = 429; server.refusesOnce = true;
    server.beforeWrite = async () => { other = drainWeighIns(accountHandle(), { tz: "UTC", fetchImpl: lost }); await new Promise((done) => setTimeout(done, 5)); };
    await expect(undoLogWeight(wrong)).rejects.toThrow(KEPT);
    await other; await reconnect();
    expect(held()).toEqual(both(WRONG_KG * LB_PER_KG));
  });

  describe("when another phone logged a newer weight", () => {
    const NEWER = 126;
    it.each([["no earlier weight", null], ["an earlier weight", 129]])("leaves it alone and shows it, with %s", async (_label, earlier) => {
      if (earlier) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
      const card = await log(WRONG_KG);
      server.weights.set(DATE, NEWER);
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
      expect((await waiting()).weights).toEqual([]);
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
    });
    it.each([["no earlier weight", null], ["an earlier weight", 129]])("leaves it alone when it comes while the Undo is on its way, with %s", async (_label, earlier) => {
      if (earlier) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
      const card = await log(WRONG_KG);
      server.beforeWrite = async () => { server.weights.set(DATE, NEWER); };
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
    });
    it("leaves it alone when the first request of the Undo got no answer", async () => {
      updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
      const card = await log(WRONG_KG);
      server.beforeWrite = async () => { server.weights.set(DATE, NEWER); throw new TypeError("Failed to fetch"); };
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
      expect((await waiting()).weights).toEqual([]);
    });
    it("does not send the weight of the phone over it, after an Undo that lost its connection", async () => {
      const card = await log(WRONG_KG);
      server.beforeWrite = async () => { server.online = false; throw new TypeError("Failed to fetch"); };
      await expect(undoLogWeight(card)).rejects.toThrow(KEPT);
      expect((await waiting()).weights).toEqual([WRONG_KG * LB_PER_KG]);
      server.weights.set(DATE, NEWER);
      await reconnect();
      expect(held()).toEqual({ phone: null, server: NEWER });
      expect((await waiting()).weights).toEqual([]);
    });
  });
  describe("when another phone logged a weight before the card", () => {
    const EARLIER = 127.4;
    it.each([["none", undefined], ["an older one", 129]])("gives that weight back, when this phone has %s", async (_label, mine) => {
      if (mine) updateDay(DATE, { weightLb: mine });
      server.weights.set(DATE, EARLIER);
      const card = await log(WRONG_KG);
      expect(card.previousLb).toBe(EARLIER);
      await undoLogWeight(card);
      expect(held()).toEqual(both(EARLIER));
      expect(server.deletes).toBe(0);
    });
    it("gives back a weight of this phone that had not been sent yet, because it is the newer one", async () => {
      server.weights.set(DATE, EARLIER); server.online = false;
      await saveMorningWeight(DATE, 129, () => {}, { tz: "UTC", fetchImpl });
      server.online = true;
      const card = await log(WRONG_KG);
      expect(card.previousLb).toBe(129);
      await undoLogWeight(card);
      expect(held()).toEqual(both(129));
    });
    it("keeps the exact weight of this phone when the server has the same grams", async () => {
      await log(58.1234);
      expect((await log(WRONG_KG)).previousLb).toBe(58.1234 * LB_PER_KG);
    });
    it.each([["none", null], ["the other phone's", EARLIER]])("gives back what was there when a sync sends the queue at the same moment: %s", async (_label, was) => {
      if (was) server.weights.set(DATE, was);
      let first = true;
      const racing = (async (...args: Parameters<typeof fetch>) => {
        if (first) { first = false; await drainWeighIns(accountHandle(), { tz: "UTC", fetchImpl }); }
        return fetchImpl(...args);
      }) as typeof fetch;
      const card = await log(WRONG_KG, { fetchImpl: racing });
      expect(card.previousLb).toBe(was);
      await undoLogWeight(card);
      expect(held()).toEqual(both(was));
    });
    it.each([["arrived", true, null], ["did not arrive", false, EARLIER]])("does not give back the card's own weight when the page closed before the answer, and the first request %s", async (_label, arrived, back) => {
      server.weights.set(DATE, EARLIER);
      let sent = false;
      void log(WRONG_KG, { fetchImpl: (async (...args: Parameters<typeof fetch>) => { if (arrived) await fetchImpl(...args); sent = true; return new Promise<Response>(() => {}); }) as typeof fetch });
      await vi.waitFor(() => { expect(sent).toBe(true); });
      __resetWeighInDrain();
      const card = await log(WRONG_KG, { again: true });
      expect(card.previousLb).toBe(back);
      await undoLogWeight(card);
      expect(held()).toEqual(both(back));
    });
    it("gives it back too when an Undo of this phone still waits", async () => {
      updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
      const first = await log(WRONG_KG);
      server.beforeWrite = async () => { server.online = false; throw new TypeError("Failed to fetch"); };
      await expect(undoLogWeight(first)).rejects.toThrow(KEPT);
      expect((await waiting()).weights).toHaveLength(1);
      server.online = true; server.weights.set(DATE, EARLIER);
      const card = await log(90);
      await undoLogWeight(card);
      expect(held()).toEqual(both(EARLIER));
    });
    it("goes by this phone when the server does not say it", async () => {
      server.old = true; server.weights.set(DATE, 129); updateDay(DATE, { weightLb: 129 });
      expect((await log(WRONG_KG)).previousLb).toBe(129);
    });
  });
  describe("when another phone logged a newer weight, and something still waited here", () => {
    const NEWER = 126, DAY_BEFORE = "2026-09-18", other = { kind: "log_weight" as const, actionId: "day-before", flagged: [], date: DAY_BEFORE, kg: WRONG_KG };
    it.each([["no earlier weight", null], ["an earlier weight", 129]])("still undoes today when the newer one is of another day, with %s", async (_label, earlier) => {
      const yesterday = expectAppliedToken(await applyLogWeight(other, { tz: "UTC", fetchImpl }), "log_weight");
      server.beforeWrite = async () => { server.online = false; throw new TypeError("Failed to fetch"); };
      await expect(undoLogWeight({ ...yesterday, fetchImpl })).rejects.toThrow(KEPT);
      server.weights.set(DAY_BEFORE, NEWER); server.online = true;
      if (earlier) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
      await undoLogWeight(await log(WRONG_KG));
      expect(held()).toEqual(both(earlier));
      expect([server.weights.get(DAY_BEFORE), getDay(DAY_BEFORE)?.weightLb]).toEqual([NEWER, undefined]);
    });
    it.each([["no earlier weight", null], ["an earlier weight", 129]])("does not send a weight that was logged offline over it, with %s", async (_label, earlier) => {
      if (earlier) { updateDay(DATE, { weightLb: earlier }); server.weights.set(DATE, earlier); }
      server.online = false;
      const card = await log(WRONG_KG);
      server.online = true; server.weights.set(DATE, NEWER);
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
      expect((await waiting()).weights).toEqual([]);
    });
    it("still undoes a weight that was logged offline when nobody else logged one", async () => {
      server.online = false;
      await log(RIGHT_KG); const card = await log(WRONG_KG);
      server.online = true;
      await undoLogWeight(card);
      expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
    });
    it("puts back the weight before it when both were logged offline, over one that the server had", async () => {
      updateDay(DATE, { weightLb: 129 }); server.weights.set(DATE, 129);
      server.online = false;
      await log(RIGHT_KG); const card = await log(WRONG_KG);
      server.online = true;
      await undoLogWeight(card);
      expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
    });
    it("drops the targets that wait for the old weight", async () => {
      withProfile();
      server.online = false;
      const card = await log(WRONG_KG);
      await reconnect(); server.weights.set(DATE, NEWER);
      expect((await waiting()).targets).toHaveLength(1);
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect((await waiting()).targets).toEqual([]);
    });
    it("leaves it alone for a card from before the token kept its weight", async () => {
      const card = { ...await log(WRONG_KG), lb: undefined };
      server.weights.set(DATE, NEWER);
      await expect(undoLogWeight(card)).rejects.toThrow(LEFT_ALONE);
      expect(held()).toEqual({ phone: null, server: NEWER });
    });
  });
  it("has the phone in step with the server before it cancels the targets that wait", async () => {
    withProfile();
    server.online = false;
    const token = await log(WRONG_KG);
    await reconnect();
    vi.mocked(cancelPendingTargetRevision).mockImplementationOnce(async () => {
      expect(held()).toEqual(both(null));
      await resume(OTHER_USER); updateDay(DATE, { weightLb: 150 }); // The account changes right then.
    });
    await undoLogWeight(token).catch(() => {});
    expect(getDay(DATE)?.weightLb).toBe(150);
    await resume();
    expect(held()).toEqual(both(null));
  });

  it("puts the weight back on the server when the answer to its delete is lost", async () => {
    const token = await log(RIGHT_KG);
    server.answers = false;
    await expect(undoLogWeight(token)).rejects.toThrow(KEPT);
    expect(held()).toEqual(both(RIGHT_KG * LB_PER_KG));
  });

  it("leaves another account's weight alone across a switch and back", async () => {
    const wrong = await log(WRONG_KG);
    await log(RIGHT_KG);
    await resume(OTHER_USER);
    updateDay(DATE, { weightLb: 150 });
    await resume();
    await expect(undoLogWeight(wrong)).rejects.toThrow(LEFT_ALONE);
    expect(getDay(DATE)?.weightLb).toBe(RIGHT_KG * LB_PER_KG);
    await resume(OTHER_USER);
    expect(getDay(DATE)?.weightLb).toBe(150);
  });
});

/** Opens the app again as `userId`: a new account handle, the same storage. */
async function resume(userId = TEST_USER) {
  await closeAllAccountDbs(); unbindAccount(); __resetStoreCache();
  return bindAccount(userId);
}
