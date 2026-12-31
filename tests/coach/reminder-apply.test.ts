// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyDeleteReminder, applySetReminder, ON_ANOTHER_PHONE, ON_NO_PHONE, undoDeleteReminder, undoSetReminder } from "@/lib/coach/apply-reminder";
import { ACCOUNT_HEADER, AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { giveAddress, installPhone, phone as browser, removePhone } from "@/tests/helpers/fake-phone";
import { jsonRes } from "./_w4c1_helpers";

const ID = "3f1b1a2c-0000-4000-8000-000000000501", ctx = { tz: "America/Denver" };
const action = { kind: "set_reminder" as const, text: "Stretch", time: "08:00", weekdays: [0, 1, 6], actionId: ID, flagged: [] };
type Answers = { set?: () => Response; phone?: () => Response };
function server({ set = () => jsonRes({ status: "set", key: "k", reminders: [] }), phone = () => jsonRes({ here: true, words: false, others: 0 }) }: Answers = {}) {
  const calls: { path: string; method: string; body: unknown; account: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    calls[calls.length] = { path, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, account: new Headers(init.headers).get(ACCOUNT_HEADER) };
    return path.endsWith("/devices") ? phone() : set();
  }));
  return calls;
}
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); installPhone(); giveAddress("https://service.test/1", null); browser.permission = "granted"; });
afterEach(() => { removePhone(); vi.unstubAllGlobals(); unbindAccount(); });

it("sets it with the id of the action, so a card that runs twice sets one", async () => {
  const calls = server();
  expect(await applySetReminder(action, ctx)).toEqual({ status: "applied", token: { kind: "set_reminder", id: ID } });
  await applySetReminder({ ...action, weekdays: undefined, date: "2026-12-27" }, ctx);
  expect(calls.filter(({ path }) => path === "/api/reminders").map(({ method, body, account }) => [method, body, account])).toEqual([
    ["POST", { id: ID, text: "Stretch", time: "08:00", date: null, days: [7, 1, 6], zone: "America/Denver" }, TEST_USER],
    ["POST", { id: ID, text: "Stretch", time: "08:00", date: "2026-12-27", days: null, zone: "America/Denver" }, TEST_USER],
  ]);
});
it("says when this phone shows none, and stays set when it cannot find out", async () => {
  const notices = async (phone: () => Response) => { server({ phone }); return applySetReminder(action, ctx); };
  expect(await notices(() => jsonRes({ here: false, words: false, others: 0 }))).toMatchObject({ status: "applied", notices: [ON_NO_PHONE] });
  expect(await notices(() => jsonRes({ here: false, words: false, others: 2 }))).toMatchObject({ status: "applied", notices: [ON_ANOTHER_PHONE] });
  expect(await notices(() => { throw new TypeError("Failed to fetch"); })).toEqual({ status: "applied", token: { kind: "set_reminder", id: ID } });
});
it("says why it is not set", async () => {
  const reason = async (set: () => Response) => { server({ set }); const got = await applySetReminder(action, ctx); return got.status === "failed" ? got.reason : got.status; };
  expect(await reason(() => jsonRes({ status: "past", key: "k", reminders: [] }))).toBe("That time is over. Ask for a later one.");
  expect(await reason(() => jsonRes({ status: "full", key: "k", reminders: [] }))).toMatch(/^20 reminders are waiting already\./);
  expect(await reason(() => { throw new TypeError("Failed to fetch"); })).toBe("That did not save. Try again.");
  expect(await reason(() => jsonRes({ error: { code: "reminders_off", message: "Reminders are not on yet." } }, 404))).not.toBe("applied");
});
it("undoes it, and never as another account", async () => {
  const calls = server();
  await undoSetReminder({ kind: "set_reminder", id: ID });
  expect(calls).toMatchObject([{ path: `/api/reminders?id=${ID}`, method: "DELETE", account: TEST_USER }]);
  server({ set: () => { unbindAccount(); bindAccount("other-user"); return jsonRes({ status: "set", key: "k", reminders: [] }); } });
  await expect(applySetReminder(action, ctx)).rejects.toBeInstanceOf(AccountChanged);
});

const was = { id: ID.replace("501", "777"), text: "Stretch", time: "08:00", date: null, days: [1, 3], zone: "Europe/Berlin" };
const other = { ...was, id: ID.replace("501", "778"), text: "Walk" }, extra = { nextAt: "2027-01-01T07:00:00Z", lastAt: null, lastResult: null };
it("changes the one that is there, and Undo brings back how it was", async () => {
  const calls = server(), done = await applySetReminder({ ...action, was }, ctx);
  expect(calls[0]).toMatchObject({ method: "POST", body: { id: was.id, days: [7, 1, 6], zone: "America/Denver" } });
  calls.length = 0; await applySetReminder({ ...action, text: "Stretch my back", weekdays: [1, 3], was }, ctx);
  expect(calls[0], "other words, and still on the clock that it was set on").toMatchObject({ body: { text: "Stretch my back", days: [1, 3], zone: "Europe/Berlin" } });
  if (done.status !== "applied" || done.token?.kind !== "set_reminder") throw new Error("not set");
  calls.length = 0; await undoSetReminder(done.token);
  expect(calls).toMatchObject([{ path: "/api/reminders", method: "POST", body: was }]);
});
it("deletes those that they named, and Undo sets them again as the server had them", async () => {
  const removed = [{ ...was, ...extra, text: "Stretch more" }, { ...other, ...extra }];
  const calls = server({ set: () => jsonRes({ removed: removed.shift() ?? null, key: "k", reminders: [] }) });
  const done = await applyDeleteReminder({ kind: "delete_reminder", reminders: [was, other], actionId: ID, flagged: [] }, {});
  expect(calls.map(({ path, method }) => [method, path])).toEqual([["DELETE", `/api/reminders?id=${was.id}`], ["DELETE", `/api/reminders?id=${other.id}`]]);
  expect(done).toEqual({ status: "applied", token: { kind: "delete_reminder", reminders: [{ ...was, text: "Stretch more" }, other] } });
  const again = server(); if (done.status !== "applied" || done.token?.kind !== "delete_reminder") throw new Error("not deleted");
  await undoDeleteReminder(done.token);
  expect(again.map(({ body }) => body)).toEqual([null, { ...was, text: "Stretch more" }, other]);
});
it("says how many it deleted, and never brings back what is over", async () => {
  const del = (reminders: typeof was[]) => applyDeleteReminder({ kind: "delete_reminder", reminders, actionId: ID, flagged: [] }, {});
  let n = 0; server({ set: () => jsonRes({ removed: n++ ? null : { ...was, ...extra }, key: "k", reminders: [] }) });
  expect(await del([was, other])).toMatchObject({ status: "applied", token: { reminders: [was] }, notices: ["Deleted 1 of 2. See the others in Settings › Reminders."] });
  expect(await del([was])).toEqual({ status: "failed", reason: "I could not find that reminder. Which one do you mean?" });
  server({ set: () => jsonRes({ status: "past", key: "k", reminders: [] }) });
  await expect(undoDeleteReminder({ kind: "delete_reminder", reminders: [was] })).rejects.toThrow("Its time is over, so it cannot come back.");
});
it("says so when Undo brings back one and not the other", async () => {
  const token = { kind: "delete_reminder" as const, reminders: [was, other] }, set = () => jsonRes({ status: "set", key: "k", reminders: [] });
  // The first answer is the list of those that are there.
  let n = 0; const lost = server({ set: () => (n++ > 1 ? jsonRes({ error: "unavailable" }, 503) : set()) });
  await expect(undoDeleteReminder(token)).rejects.toThrow(); expect(lost).toHaveLength(3);
  // One that is over cannot come back, and the other one did.
  n = 0; server({ set: () => (n++ === 1 ? jsonRes({ status: "past", key: "k", reminders: [] }) : set()) });
  await expect(undoDeleteReminder(token)).resolves.toBeUndefined();
});
it("leaves a reminder alone that they changed or deleted since", async () => {
  const left = { ...was, time: "09:00" }, there = (...reminders: typeof was[]) => server({ set: () => jsonRes({ status: "set", key: "k", reminders: reminders.map((r) => ({ ...r, ...extra })) }) });
  there(left); const done = await applySetReminder({ ...action, time: "09:00", weekdays: [1, 3], was }, ctx); expect(done).toMatchObject({ token: { kind: "set_reminder", id: was.id, was, left } });
  const token = { kind: "set_reminder" as const, id: was.id, was, left }, made = { kind: "set_reminder" as const, id: was.id, left };
  const only = async (calls: ReturnType<typeof server>, work: Promise<unknown>, says: string) => { await expect(work).rejects.toThrow(says); expect(calls.map(({ method }) => method)).toEqual(["GET"]); };
  await only(there({ ...left, text: "Walk" }), undoSetReminder(token), "has changed since"); await only(there({ ...left, time: "10:00" }), undoSetReminder(made), "has changed since");
  await only(there(other), undoSetReminder(token), "was deleted since"); expect(await (there(was), undoSetReminder(token))).toEqual({ already: true });
  const ok = there(left); await undoSetReminder(token); await undoSetReminder(made); expect(ok.map(({ method }) => method)).toEqual(["GET", "POST", "GET", "DELETE"]);
  const back = there({ ...was, time: "12:00" }); expect(await undoDeleteReminder({ kind: "delete_reminder", reminders: [was] })).toEqual({ already: true }); expect(back).toHaveLength(1);
});
