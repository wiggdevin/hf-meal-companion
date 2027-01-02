/** T8 §2 single-save weigh-in client tests (post, refusal, superseding, account changes, offline, unbound). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, AccountNotBound } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns, readPendingWeighIns, saveWeighIn, WEIGHT_CHANGED } from "@/lib/health/weigh-in-client";
import { LB_PER_KG } from "@/lib/health/units";
import { getDay, updateDay } from "@/lib/store";
import {
  account, bodies, DATE_SEP, expectDrainIdle, fail, ok, okFetch, rec, reqBody,
  resetWeighInWorld, saveOffline, signOut, switchAccount, TZ, USER_A, USER_B,
} from "./weigh-in-harness";

beforeEach(resetWeighInWorld);

describe("a weigh-in the server answers", () => {
  it("posts the day, the zone and the pounds, and queues nothing", async () => {
    const fetchImpl = okFetch();
    expect(await saveWeighIn(DATE_SEP, 170, { fetchImpl, tz: TZ })).toBeNull();
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe("/api/health/weigh-in");
    expect(bodies(fetchImpl)).toEqual([reqBody(DATE_SEP, 170)]);
    expect(await readPendingWeighIns(account())).toEqual([]);
  });
  it("hands a refusal's own words back for the FAB to show, and does not retry it", async () => {
    const msg = "That weight looks wrong. Check it and try again.";
    expect(await saveWeighIn(DATE_SEP, 10, { fetchImpl: vi.fn(async () => fail(422, msg)), tz: TZ })).toBe(msg);
    expect(await readPendingWeighIns(account())).toEqual([]);
  });
  it("retires a parked weigh-in for the same day once a later one is accepted", async () => {
    await saveOffline(DATE_SEP, 170);
    expect(await readPendingWeighIns(account())).toHaveLength(1);
    await saveWeighIn(DATE_SEP, 171, { fetchImpl: okFetch(), tz: TZ });
    expect(await readPendingWeighIns(account())).toEqual([]);
    await expectDrainIdle();
  });
  it("leaves a parked weigh-in alone when a LATER number for that day is refused", async () => {
    await saveOffline(DATE_SEP, 170);
    await saveWeighIn(DATE_SEP, 10, { fetchImpl: vi.fn(async () => fail(422)), tz: TZ });
    expect(await readPendingWeighIns(account())).toEqual([rec(DATE_SEP, 170)]);
    __resetWeighInDrain();
    const later = okFetch();
    expect(await drainWeighIns(account(), { fetchImpl: later })).toEqual({ posted: 1, pending: 0 });
    expect(bodies(later)).toEqual([reqBody(DATE_SEP, 170)]);
  });
});

describe("the weight that a weigh-in replaced", () => {
  const save = async (answer: () => Response) => {
    const onReplaced = vi.fn();
    expect(await saveWeighIn(DATE_SEP, 170, { fetchImpl: vi.fn(async () => answer()), tz: TZ, onReplaced })).toBeNull();
    return onReplaced.mock.calls;
  };
  it("comes in the pounds that somebody typed", async () => {
    expect(await save(() => Response.json({ kg: 77.111, replacedKg: 81.647 }))).toEqual([[180]]);
    expect(await save(() => Response.json({ kg: 77.111, replacedKg: 58.1 }))).toEqual([[58.1 * LB_PER_KG]]);
  });
  it("is null when the day had none", async () => {
    expect(await save(() => Response.json({ kg: 77.111, replacedKg: null }))).toEqual([[null]]);
  });
  it.each([
    ["the server does not say it", () => Response.json({ kg: 77.111 })],
    ["the answer cannot be read", () => new Response("<html>", { status: 200 })],
    ["the server did not save it", () => fail(503)],
  ])("is not told when %s", async (_why, answer) => { expect(await save(answer)).toEqual([]); });
  it("does not hold the phone when the answer stops halfway, and does not send it again", async () => {
    const fetchImpl = vi.fn(async () => new Response(new ReadableStream({ start() { /* never ends */ } }), { status: 200 }));
    expect(await saveWeighIn(DATE_SEP, 170, { fetchImpl, tz: TZ, timeoutMs: 20 })).toBeNull();
    expect(await readPendingWeighIns(account())).toEqual([]);
  });
});

describe("an Undo that names the weights it has seen", () => {
  const undo = (fetchImpl: typeof fetch) => saveWeighIn(DATE_SEP, 170, { fetchImpl, tz: TZ, over: [180, 170] });
  const changed = () => Response.json({ error: "weight_changed", message: "no" }, { status: 409 });
  it("sends them, and keeps them while it waits", async () => {
    const online = okFetch();
    expect(await undo(online)).toBeNull();
    expect(bodies(online)).toEqual([{ ...reqBody(DATE_SEP, 170), over: [180, 170] }]);
    expect(await undo(vi.fn(async () => fail(503)))).toBeNull();
    __resetWeighInDrain();
    const later = okFetch();
    expect(await drainWeighIns(account(), { fetchImpl: later })).toEqual({ posted: 1, pending: 0 });
    expect(bodies(later)).toEqual([{ ...reqBody(DATE_SEP, 170), over: [180, 170] }]);
  });
  it("is over when the server has another weight by now", async () => {
    expect(await undo(vi.fn(async () => changed()))).toBe(WEIGHT_CHANGED);
    expect(await readPendingWeighIns(account())).toEqual([]);
  });
  it("is over in the queue too, and the phone lets go of its old weight", async () => {
    await undo(vi.fn(async () => fail(503)));
    updateDay(DATE_SEP, { weightLb: 170 });
    __resetWeighInDrain();
    expect(await drainWeighIns(account(), { fetchImpl: vi.fn(async () => changed()) })).toEqual({ posted: 0, pending: 0, changed: [DATE_SEP] });
    expect([await readPendingWeighIns(account()), getDay(DATE_SEP)?.weightLb]).toEqual([[], undefined]);
  });
  it("lets go of the weight that the Undo was for as well", async () => {
    await undo(vi.fn(async () => fail(503)));
    updateDay(DATE_SEP, { weightLb: 180 });
    __resetWeighInDrain();
    await drainWeighIns(account(), { fetchImpl: vi.fn(async () => changed()) });
    expect(getDay(DATE_SEP)?.weightLb).toBeUndefined();
  });
  it("waits on any other 409", async () => {
    expect(await undo(vi.fn(async () => fail(409)))).toBeNull();
    expect(await readPendingWeighIns(account())).toHaveLength(1);
  });
});

describe("a save whose account changes underneath it", () => {
  it("retires nothing when the account flipped while the post was in the air", async () => {
    await saveOffline(DATE_SEP, 170);
    const switching = vi.fn(async () => { switchAccount(USER_B); return ok(); });
    await expect(saveWeighIn(DATE_SEP, 171, { fetchImpl: switching, tz: TZ })).rejects.toThrow(AccountChanged);
    expect(await readPendingWeighIns(switchAccount(USER_A))).toEqual([rec(DATE_SEP, 170), rec(DATE_SEP, 171)]);
  });
  it("never replays 170 over an accepted 171 whose answer was lost to a switch", async () => {
    await saveOffline(DATE_SEP, 170);
    const accepted = vi.fn(async () => { switchAccount(USER_B); return ok(); });
    await expect(saveWeighIn(DATE_SEP, 171, { fetchImpl: accepted, tz: TZ })).rejects.toThrow(AccountChanged);
    expect(bodies(accepted)).toEqual([reqBody(DATE_SEP, 171)]);
    const back = switchAccount(USER_A);
    __resetWeighInDrain();
    const drain = okFetch();
    expect(await drainWeighIns(back, { fetchImpl: drain })).toEqual({ posted: 1, pending: 0 });
    expect(bodies(drain)).toEqual([reqBody(DATE_SEP, 171)]);
  });
  it("posts the older parked value only after the newer one is refused", async () => {
    await saveOffline(DATE_SEP, 170);
    const lostRes = vi.fn(async () => { switchAccount(USER_B); return fail(422); });
    await expect(saveWeighIn(DATE_SEP, 10, { fetchImpl: lostRes, tz: TZ })).rejects.toThrow(AccountChanged);
    const back = switchAccount(USER_A);
    const drain = vi.fn(async (_url: unknown, init?: RequestInit) =>
      (JSON.parse(String(init?.body)) as { lb: number }).lb === 10 ? fail(422) : ok());
    for (let i = 0; i < 2; i += 1) { __resetWeighInDrain(); await drainWeighIns(back, { fetchImpl: drain as never }); }
    expect(bodies(drain)).toEqual([reqBody(DATE_SEP, 10), reqBody(DATE_SEP, 170)]);
    expect(await readPendingWeighIns(back)).toEqual([]);
  });
});

describe("a weigh-in the server never hears or with no account bound", () => {
  it("leaves the day in the pending list when the route fails", async () => {
    expect(await saveOffline(DATE_SEP, 170)).toBeNull();
    expect(await readPendingWeighIns(account())).toEqual([rec(DATE_SEP, 170)]);
  });
  it("queues a 5xx, and keeps only the last number for a day", async () => {
    const down = vi.fn(async () => fail(503));
    await saveWeighIn(DATE_SEP, 170, { fetchImpl: down, tz: TZ });
    await saveWeighIn(DATE_SEP, 171, { fetchImpl: down, tz: TZ });
    expect(await readPendingWeighIns(account())).toEqual([rec(DATE_SEP, 171)]);
  });
  it("throws instead of parking an unowned record", async () => {
    signOut();
    await expect(saveOffline(DATE_SEP, 170)).rejects.toThrow(AccountNotBound);
    expect(await readPendingWeighIns(switchAccount(USER_A))).toEqual([]);
  });
});

describe("a late answer to an earlier weigh-in", () => {
  it.each([["accepted", () => ok()], ["not answered", () => fail(503)]])("keeps the newer number that still waits, when the earlier one is %s", async (_how, answer) => {
    const late = vi.fn(async () => { await saveOffline(DATE_SEP, 171); return answer(); });
    await saveWeighIn(DATE_SEP, 170, { fetchImpl: late, tz: TZ });
    expect(await readPendingWeighIns(account())).toEqual([rec(DATE_SEP, 171)]);
  });

  it("does not queue the earlier number again once a later one was accepted", async () => {
    const late = vi.fn(async () => { await saveWeighIn(DATE_SEP, 171, { fetchImpl: async () => ok(), tz: TZ }); return fail(503); });
    await saveWeighIn(DATE_SEP, 170, { fetchImpl: late, tz: TZ });
    expect(await readPendingWeighIns(account())).toEqual([]);
  });
});
