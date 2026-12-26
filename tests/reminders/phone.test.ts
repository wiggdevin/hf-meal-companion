// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { __resetDeparture, __setDepartureDeps, beginDeparture } from "@/lib/device/departure";
import { lookHere, phoneCannot, turnOffHere, turnOffOthers, turnOnHere } from "@/lib/reminders/phone";
import type { PhoneAnswer } from "@/lib/reminders/types";
import { giveAddress, installPhone, KEY, phone, removePhone } from "@/tests/helpers/fake-phone";

const [A, B] = ["a", "b"].map((x) => `${x.repeat(8)}-${x.repeat(4)}-4${x.repeat(3)}-8${x.repeat(3)}-${x.repeat(12)}`), OWNER = "smc:device:reminders-for", ADDRESS = "smc:device:reminders-at", HERE = { here: true, words: false, others: 0 };
const server = vi.fn<(method: string, body: Record<string, unknown>) => unknown>();
let h: AccountHandle;
beforeEach(() => {
  installPhone(); localStorage.clear(); server.mockReset().mockReturnValue(HERE); h = bindAccount(A);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { expect(url).toBe("/api/reminders/devices"); const said = server(String(init.method), JSON.parse(String(init.body))); return said instanceof Response ? said : Response.json(said); }));
});
afterEach(() => { removePhone(); __resetDeparture(); unbindAccount(); vi.useRealTimers(); vi.restoreAllMocks(); delete window.jadasNative; });

describe("what is in the way", () => {
  const browser = (userAgent: string, more: object = {}) => { Reflect.deleteProperty(window, "PushManager"); vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent); for (const [k, v] of Object.entries(more)) Object.defineProperty(navigator, k, { configurable: true, value: v }); };
  afterEach(() => { for (const k of ["standalone", "platform", "maxTouchPoints"]) Reflect.deleteProperty(navigator, k); });
  it("nothing in a browser that can", () => { expect(phoneCannot()).toBeNull(); phone.permission = "denied"; expect(phoneCannot()).toBe("denied"); });
  it("the Home Screen on an iPhone and an iPad, and the version once it is there", () => {
    browser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari"); expect(phoneCannot()).toBe("home_screen");
    browser("Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) Safari", { standalone: true }); expect(phoneCannot()).toBe("unsupported");
    browser("Mozilla/5.0 (Macintosh) Safari", { platform: "MacIntel", maxTouchPoints: 5, standalone: false }); expect(phoneCannot()).toBe("home_screen");
    browser("Mozilla/5.0 (Macintosh) Safari", { platform: "MacIntel", maxTouchPoints: 0 }); expect(phoneCannot()).toBe("unsupported");
  });
  it("the iPhone app, which has no such messages", () => { window.jadasNative = { isNativeIOS: true }; expect(phoneCannot()).toBe("in_app"); });
});

describe("turning reminders on", () => {
  it("asks the person first, then gives the server the address with its keys", async () => {
    expect(await turnOnHere(h, KEY)).toEqual(HERE);
    expect(phone.subscribe).toHaveBeenCalledExactlyOnceWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array(Buffer.from(KEY, "base64url")) });
    const endpoint = "https://service.test/1"; expect(server.mock.calls).toEqual([["PUT", { endpoint, p256dh: `p-${endpoint}`, auth: `a-${endpoint}`, words: null }]]); expect(localStorage.getItem(OWNER)).toBe(A);
    await turnOnHere(h, KEY, true); expect(phone.subscribe).toHaveBeenCalledTimes(1); expect(server.mock.lastCall![1]).toMatchObject({ endpoint, words: true });
  });
  it("gives no address when the person says no or closes the question", async () => {
    phone.taps = "denied"; await expect(turnOnHere(h, KEY)).rejects.toMatchObject({ why: "denied" });
    phone.permission = "default"; phone.taps = "default"; await expect(turnOnHere(h, KEY)).rejects.toMatchObject({ why: "not_now" });
    expect([phone.subscribe.mock.calls.length, server.mock.calls.length, localStorage.getItem(OWNER)]).toEqual([0, 0, null]);
  });
  it("does not start with a worker that would show nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); phone.current = false; const on = expect(turnOnHere(h, KEY)).rejects.toMatchObject({ why: "old_app" });
    await vi.advanceTimersByTimeAsync(3_000); await on; expect(phone.subscribe).not.toHaveBeenCalled();
  });
  it("takes a new address when the server has another key", async () => {
    giveAddress("https://service.test/old", `B${"A".repeat(86)}`); expect(await lookHere(h, KEY)).toEqual({ ...HERE, here: false }); expect(server.mock.lastCall).toEqual(["POST", { endpoint: "https://service.test/old" }]);
    await turnOnHere(h, KEY); expect(phone.unsubscribed.mock.calls).toEqual([["https://service.test/old"]]); expect(server.mock.lastCall![1]).toMatchObject({ endpoint: "https://service.test/1" });
    giveAddress("https://service.test/silent", null); await turnOnHere(h, KEY); expect(server.mock.lastCall![1], "a browser that does not say its key").toMatchObject({ endpoint: "https://service.test/silent" });
  });
  it("says so when the service of the browser fails", async () => {
    phone.subscribe.mockRejectedValue(new DOMException("x", "AbortError")); await expect(turnOnHere(h, KEY)).rejects.toMatchObject({ why: "no_answer" }); expect(server).not.toHaveBeenCalled();
  });
});

describe("a browser with a service that the server does not know", () => {
  const known = (method: string, { endpoint }: Record<string, unknown>) => (endpoint === null ? { here: false, words: false, others: 2 } : new Response(JSON.stringify({ error: "invalid_request" }), { status: 400 }));
  it("gives the address up, says that it cannot, and is not stuck after that", async () => {
    server.mockImplementation(known); await expect(turnOnHere(h, KEY)).rejects.toMatchObject({ why: "unsupported" });
    expect([phone.address, localStorage.getItem(OWNER), localStorage.getItem(ADDRESS)]).toEqual([null, null, null]); expect(await lookHere(h, KEY)).toEqual({ here: false, words: false, others: 2 });
  });
  it("still sees the other phones, and turns them and itself off", async () => {
    server.mockImplementation(known); giveAddress("https://service.test/1");
    expect(await lookHere(h, KEY)).toMatchObject({ here: false, others: 2 }); await turnOffOthers(h); expect(server.mock.lastCall).toEqual(["DELETE", { endpoint: null, which: "others" }]);
    await turnOffHere(h); expect(phone.address).toBeNull();
  });
});

describe("a phone that is blocked", () => {
  it("is not counted as another one, with its address and without it", async () => {
    await turnOnHere(h, KEY); phone.permission = "denied"; await lookHere(h, KEY); expect(server.mock.lastCall).toEqual(["POST", { endpoint: "https://service.test/1" }]);
    phone.address = null; expect(await lookHere(h, KEY), "the browser ended it").toEqual({ ...HERE, here: false }); expect(server.mock.lastCall).toEqual(["POST", { endpoint: "https://service.test/1" }]);
    expect(await turnOffOthers(h)).toMatchObject({ here: false }); expect(server.mock.lastCall).toEqual(["DELETE", { endpoint: "https://service.test/1", which: "others" }]);
  });
});

describe("turning reminders off", () => {
  const LEFT = { here: false, words: false, others: 1 };
  it("ends the address at the server and in the browser", async () => {
    giveAddress("https://service.test/1"); server.mockReturnValue(LEFT); expect(await turnOffHere(h)).toEqual(LEFT);
    expect(server.mock.calls).toEqual([["DELETE", { endpoint: "https://service.test/1", which: "this" }]]); expect([phone.address, localStorage.getItem(OWNER)]).toEqual([null, null]);
  });
  it("works without the server, and is not said to work when neither lets go", async () => {
    giveAddress("https://service.test/1"); server.mockReturnValue(new Response("{}", { status: 503 })); expect(await turnOffHere(h)).toEqual({ here: false, words: false, others: 0 });
    giveAddress("https://service.test/2").unsubscribe = async () => { throw new Error("no"); }; await expect(turnOffHere(h)).rejects.toThrow();
  });
  it("leaves this phone on when the others go", async () => {
    giveAddress("https://service.test/1"); await turnOffOthers(h); expect(server.mock.calls).toEqual([["DELETE", { endpoint: "https://service.test/1", which: "others" }]]); expect(phone.address).not.toBeNull();
  });
});

describe("a phone that more than one person uses", () => {
  const settle = () => new Promise((done) => setTimeout(done, 10));
  it("gives its address up at sign-out, and keeps it when only the page goes", async () => {
    const leave = async (signOut?: () => Promise<void | "another-account">) => { h = bindAccount(A); await turnOnHere(h, KEY); __setDepartureDeps({ reload: vi.fn(), quietMs: 1, settleMs: 50 }); expect(await beginDeparture({ signOut })).toBe("leaving"); const { address } = phone; __resetDeparture(); return address; };
    expect(await leave()).not.toBeNull(); expect(await leave(async () => "another-account")).not.toBeNull(); expect(await leave(async () => undefined)).toBeNull(); expect(localStorage.getItem(OWNER)).toBeNull();
  });
  it("gives it up when somebody else signs in after a session that just ended", async () => {
    await turnOnHere(h, KEY); unbindAccount(); markAccountReady(bindAccount(A)); await settle(); expect(phone.address, "the same person").not.toBeNull();
    unbindAccount(); markAccountReady(bindAccount(B)); await settle(); expect([phone.address, localStorage.getItem(OWNER)]).toEqual([null, null]);
  });
  it("knows whose address it is when the answer of the server is lost", async () => {
    server.mockImplementation(() => { throw new TypeError("offline"); }); await expect(turnOnHere(h, KEY)).rejects.toThrow(); expect([localStorage.getItem(OWNER), localStorage.getItem(ADDRESS)]).toEqual([A, "https://service.test/1"]);
    unbindAccount(); markAccountReady(bindAccount(B)); await settle(); expect([phone.address, localStorage.getItem(OWNER)]).toEqual([null, null]);
  });
  it("leaves the list of the server before the session ends", async () => {
    await turnOnHere(h, KEY); server.mockClear(); __setDepartureDeps({ reload: vi.fn(), quietMs: 1, settleMs: 50 });
    const signOut = vi.fn(async () => { expect(server.mock.calls).toEqual([["DELETE", { endpoint: "https://service.test/1", which: "this" }]]); });
    expect(await beginDeparture({ signOut })).toBe("leaving"); expect(signOut).toHaveBeenCalledOnce();
    expect(new Headers(vi.mocked(fetch).mock.lastCall![1]!.headers).get("x-smc-account")).toBe(A);
  });
  it("asks the server nothing at a sign-out when reminders were never on here, and signs out when the server does not answer", async () => {
    __setDepartureDeps({ reload: vi.fn(), quietMs: 1, settleMs: 50 }); expect(await beginDeparture({ signOut: async () => undefined })).toBe("leaving"); expect(server).not.toHaveBeenCalled();
    __resetDeparture(); unbindAccount(); h = bindAccount(A); await turnOnHere(h, KEY); server.mockImplementation(() => { throw new TypeError("offline"); });
    __setDepartureDeps({ reload: vi.fn(), quietMs: 1, settleMs: 50 }); expect(await beginDeparture({ signOut: async () => undefined })).toBe("leaving"); expect(phone.address).toBeNull();
  });
  it("does not hold up a sign-out when the browser is slow", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); await turnOnHere(h, KEY); phone.address!.unsubscribe = () => new Promise(() => {}); const { giveUpAddress } = await import("@/lib/reminders/this-phone");
    const done = vi.fn(); void giveUpAddress().then(done); await vi.advanceTimersByTimeAsync(2_000); expect(done).toHaveBeenCalled(); expect(localStorage.getItem(OWNER), "so it is tried again").toBe(A);
  });
  it("stays off when the page closed while the browser was slow", async () => {
    await turnOnHere(h, KEY); const { giveUpAddress } = await import("@/lib/reminders/this-phone"), ended = phone.address!; ended.unsubscribe = () => new Promise(() => {}); void giveUpAddress(); await settle();
    phone.address = null; server.mockClear(); phone.subscribe.mockClear(); unbindAccount(); markAccountReady(bindAccount(A)); await settle(); expect([server.mock.calls.length, phone.subscribe.mock.calls.length]).toEqual([0, 0]);
  });
});

describe("a browser that gives out another address by itself", () => {
  const OLD = "https://service.test/1", NEW = "https://service.test/2", ANSWER = { key: KEY, reminders: [] };
  /** The app starts again, and the browser has ended the address. */
  const start = async (old: PhoneAnswer, next: (typeof phone)["address"] = null) => {
    await turnOnHere(h, KEY); phone.address = next; server.mockReset().mockImplementation((method, body) => (method === "POST" && body.endpoint === OLD ? old : HERE));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => Response.json(url === "/api/reminders" ? ANSWER : server(String(init.method), JSON.parse(String(init.body))))));
    unbindAccount(); markAccountReady(bindAccount(A)); await new Promise((done) => setTimeout(done, 30));
  };
  it("gives the server the new one, with the same choice for the lock screen, and takes the old one off", async () => {
    await start({ here: true, words: true, others: 0 });
    expect(server.mock.calls).toEqual([["POST", { endpoint: OLD }], ["PUT", { endpoint: NEW, p256dh: `p-${NEW}`, auth: `a-${NEW}`, words: true }], ["DELETE", { endpoint: OLD, which: "this" }]]);
    expect(localStorage.getItem(ADDRESS)).toBe(NEW);
  });
  it("comes back when the service ended the old one, also while other phones are on", async () => {
    await start({ here: false, words: true, others: 1, ended: true }); expect(server.mock.calls.map(([method]) => method)).toEqual(["POST", "PUT", "DELETE"]); expect(server.mock.calls[1][1]).toMatchObject({ endpoint: NEW, words: true });
  });
  it.each([0, 1])("stays off when somebody turned it off, with %i others on now", async (others) => {
    await start({ here: false, words: false, others }); expect(server.mock.calls.map(([method]) => method)).toEqual(["POST"]); expect(phone.address).toBeNull();
    expect(localStorage.getItem(ADDRESS), "so it is not asked again").toBeNull();
  });
  it("asks about the old one again when the answer for the new one is lost", async () => {
    await turnOnHere(h, KEY); phone.address = null; server.mockImplementation(() => { throw new TypeError("offline"); }); await expect(turnOnHere(h, KEY)).rejects.toThrow(); expect(phone.address!.endpoint).toBe(NEW); expect(localStorage.getItem(ADDRESS)).toBe(OLD);
  });
  it("asks nobody anything while the address is the same, or when the browser may not show messages", async () => {
    await start(HERE, giveAddress(OLD)); expect(server).not.toHaveBeenCalled();
    phone.permission = "denied"; phone.address = null; unbindAccount(); markAccountReady(bindAccount(A)); await new Promise((done) => setTimeout(done, 30)); expect(server).not.toHaveBeenCalled();
  });
});
