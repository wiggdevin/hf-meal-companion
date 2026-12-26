// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applySetReminder, ON_ANOTHER_PHONE, ON_NO_PHONE, undoSetReminder } from "@/lib/coach/apply-reminder";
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
