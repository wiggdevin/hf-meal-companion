/** /api/reminders/devices over a stand-in database. The real function runs in tests/migrations/reminders-db.test.ts. */
import { createECDH } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneAnswer } from "@/lib/reminders/types";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { isServiceAddress } from "@/lib/server/notification-devices";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow } from "./_helpers";

const [A, B] = ["a", "b"].map(repeatUuid), getClaims = vi.fn(), rpc = vi.fn();
let tables: Record<string, DbRow[]>;
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => makeFakeSupabase({}, { auth: { getClaims } }) }));
vi.mock("@/lib/server/admin", async (orig) => ({ ...(await orig<object>()), adminClient: () => makeFakeSupabase(tables, { rpc }) }));
const { DELETE, POST, PUT } = await import("@/app/api/reminders/devices/route");

const at = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`, pair = createECDH("prime256v1"), KEYS = { p256dh: pair.generateKeys("base64url"), auth: "A".repeat(22) };
const row = (user_id: string, name: string, show_words = false): DbRow => ({ user_id, endpoint: at(name), show_words });
const call = (run: typeof POST, method: "POST" | "PUT" | "DELETE", body: unknown, user = A) => { getClaims.mockResolvedValue(claimsOf(user)); return run(jsonReq("https://app.test/api/reminders/devices", body, { method, headers: { [ACCOUNT_HEADER]: user } })); };
const answer = async (res: Response) => expectJson<PhoneAnswer>(res, 200);
const left = () => tables.notification_devices.map((r) => String(r.endpoint).split("/").at(-1));
beforeEach(() => {
  setRateLimitStore(memoryRateLimitStore()); vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64")); rpc.mockReset();
  rpc.mockImplementation(async (_name: string, p: DbRow) => { tables.notification_devices.push({ user_id: p.p_user_id, endpoint: p.p_endpoint, show_words: p.p_show_words ?? false }); return { data: p.p_show_words ?? false, error: null }; });
  tables = { notification_devices: [row(A, "a1", true), row(A, "a2"), row(B, "b1", true)] };
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("the phones that get the reminders", () => {
  it("says whether this browser is one of the account, and never of another", async () => {
    expect(await answer(await call(POST, "POST", { endpoint: at("a1") }))).toEqual({ here: true, words: true, others: 1 });
    expect(await answer(await call(POST, "POST", { endpoint: at("b1") }))).toEqual({ here: false, words: false, others: 2 });
    expect(await answer(await call(POST, "POST", { endpoint: null }))).toEqual({ here: false, words: false, others: 2 });
  });
  it("tells an address that has ended from one that somebody turned off", async () => {
    for (const r of tables.notification_devices) if (r.user_id === A) r.gone_at = "2026-12-01T00:00:00Z";
    expect(await answer(await call(POST, "POST", { endpoint: at("a1") }))).toEqual({ here: false, words: true, others: 0, ended: true });
    expect(await answer(await call(POST, "POST", { endpoint: at("a9") }))).toEqual({ here: false, words: false, others: 0 });
  });
  it("turns one on for the account that is signed in", async () => {
    expect(await answer(await call(PUT, "PUT", { endpoint: at("new"), ...KEYS, words: null }, B))).toEqual({ here: true, words: false, others: 1 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("notification_device_save", { p_user_id: B, p_endpoint: at("new"), p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_show_words: null });
  });
  it("turns off this one, or all the others, of this account only", async () => {
    expect(await answer(await call(DELETE, "DELETE", { endpoint: at("b1"), which: "this" }))).toEqual({ here: false, words: false, others: 2 }); expect(left()).toEqual(["a1", "a2", "b1"]);
    expect(await answer(await call(DELETE, "DELETE", { endpoint: null, which: "this" }))).toMatchObject({ others: 2 }); expect(left()).toEqual(["a1", "a2", "b1"]);
    expect(await answer(await call(DELETE, "DELETE", { endpoint: at("a1"), which: "others" }))).toEqual({ here: true, words: true, others: 0 }); expect(left()).toEqual(["a1", "b1"]);
    expect(await answer(await call(DELETE, "DELETE", { endpoint: at("a1"), which: "this" }))).toEqual({ here: false, words: false, others: 0 }); expect(left()).toEqual(["b1"]);
    tables.notification_devices.push(row(A, "a3")); await call(DELETE, "DELETE", { endpoint: null, which: "others" }); expect(left()).toEqual(["b1"]);
  });
  it("takes no address that this server should not call, and no key that locks nothing", async () => {
    for (const good of ["https://web.push.apple.com/QAbc", "https://api.push.apple.com/3/x", "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://wns2-par02p.notify.windows.com/w/?token=BQY%3d"]) expect(isServiceAddress(good), good).toBe(true);
    const wrong = ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.test/x", "https://evil.test/fcm.googleapis.com", "https://169.254.169.254/latest", "https://localhost/x", "https://notify.windows.com/x",
      "https://x.y.notify.windows.com/x", "https://push.apple.com.evil.test/", "https://FCM.googleapis.com/x", " https://fcm.googleapis.com/x", "https://fcm.googleapis.com/a/../x", "fcm.googleapis.com/x", "", `${at("")}${"a".repeat(1_000)}`];
    for (const endpoint of wrong) for (const [run, method, more] of [[POST, "POST", {}], [PUT, "PUT", { ...KEYS, words: null }], [DELETE, "DELETE", { which: "this" }]] as const) expect((await call(run, method, { endpoint, ...more })).status, `${method} ${endpoint}`).toBe(400);
    for (const over of [{ p256dh: `B${"A".repeat(86)}` }, { p256dh: "x" }, { auth: "short" }, { words: "yes" }, { user_id: B }]) { resetRateLimits(); expect((await call(PUT, "PUT", { endpoint: at("n"), ...KEYS, words: null, ...over })).status, JSON.stringify(over)).toBe(400); }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("turns none on while the server cannot send, but still turns them off", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", ""); expect(await (await call(PUT, "PUT", { endpoint: at("n"), ...KEYS, words: null })).json()).toMatchObject({ error: "reminders_off" });
    expect(await answer(await call(DELETE, "DELETE", { endpoint: at("a1"), which: "this" }))).toMatchObject({ here: false }); expect(rpc).not.toHaveBeenCalled();
  });
  it("answers nobody who is signed out", async () => {
    for (const [run, method] of [[POST, "POST"], [PUT, "PUT"], [DELETE, "DELETE"]] as const) { getClaims.mockResolvedValue({ data: null, error: null }); expect((await run(jsonReq("https://app.test/api/reminders/devices", {}, { method, headers: { [ACCOUNT_HEADER]: A } }))).status).toBe(401); }
  });
});
