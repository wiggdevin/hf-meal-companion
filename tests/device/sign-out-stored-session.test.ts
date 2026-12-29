// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://meal.example/" }
/** Sign-out against the real auth client and its cookies: nothing of the account may stay on a shared phone. */
import "fake-indexeddb/auto";
import { createBrowserClient } from "@supabase/ssr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetBoot } from "@/lib/device/boot";
import { __resetDeparture, __setDepartureDeps } from "@/lib/device/departure";
import { signOutHere } from "@/lib/device/sign-out";
import { storedSessionUser } from "@/lib/device/stored-session";
import { TAB_SIGNAL_KEY } from "@/lib/device/tab-signal";
import { A, B } from "./_harness";

/** Each test has its own project, so a client left over from an earlier one never shares its cookies. */
let project = 0, URL_ = "", KEY = "";
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
/** `pad` makes the session long enough to be split over several cookies, as real ones are. */
const session = (id: string, expiresIn: number, pad = 0) => ({
  access_token: `${b64({ alg: "HS256" })}.${b64({ sub: id, exp: now() + expiresIn })}.c2ln`, refresh_token: `refresh-${id}`,
  token_type: "bearer", expires_in: 3600, expires_at: now() + expiresIn, user: { id, user_metadata: { pad: "x".repeat(pad) } } });
const names = () => document.cookie.split("; ").filter(Boolean).map((c) => c.split("=")[0]).filter((n) => n.startsWith(KEY));
function store(value: unknown): void {
  const text = `base64-${b64(value)}`;
  const parts = text.length > 3000 ? (text.match(/.{1,3000}/g) as string[]).map((v, i) => [`${KEY}.${i}`, v]) : [[KEY, text]];
  for (const [name, v] of parts) document.cookie = `${name}=${v}; Path=/; Secure; SameSite=Lax`;
}
/** Each client reads the cookies once more for its first session, so a test ends only after all of them have. */
const started: Promise<void>[] = [], unanswered: (() => void)[] = [];
const client = (net: typeof fetch) => {
  const made = createBrowserClient(URL_, "sb_publishable_test", {
    isSingleton: false, cookieOptions: { secure: true, sameSite: "lax" }, global: { fetch: net },
    auth: { autoRefreshToken: false, detectSessionInUrl: false } });
  started.push(new Promise((done) => made.auth.onAuthStateChange((event) => { if (event === "INITIAL_SESSION") done(); })));
  return made;
};
const offline = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
/** Back online, the server still honours the refresh token of whoever is stored. */
const online = (async (_url: unknown, init?: RequestInit) => {
  const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string };
  return new Response(JSON.stringify(session(refresh_token.replace("refresh-", ""), 3600)), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const nextUser = async () => (await client(online).auth.getSession()).data.session?.user.id ?? null;

describe("signing out clears the sign-in this phone stores", () => {
  const reload = vi.fn();
  beforeEach(() => {
    project += 1; URL_ = `https://p${project}.supabase.co`; KEY = `sb-p${project}-auth-token`;
    // The auth client retries a failed refresh for 25 seconds; its waits run 100 times faster here.
    const wait = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => wait(fn, ms / 100));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_); vi.spyOn(console, "error").mockImplementation(() => {});
    __resetDeparture(); __resetBoot(); unbindAccount(); reload.mockClear();
    __setDepartureDeps({ reload, quietMs: 0, settleMs: 50_000 }); bindAccount(A);
  });
  afterEach(async () => {
    // A request still open is refused now, so its client can finish. The waits stay short until all have.
    for (const answer of unanswered.splice(0)) answer();
    await Promise.all(started.splice(0));
    __resetDeparture(); __resetBoot(); unbindAccount(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  });

  it.each([["one cookie", 0], ["several cookies", 6000]])("offline with an expired session in %s", async (_n, pad) => {
    store(session(A, -60, pad)); expect(names()).toHaveLength(pad ? 3 : 1);
    expect(await signOutHere(client(offline).auth, A)).toBe("leaving");
    expect([names(), reload.mock.calls.length, await nextUser()]).toEqual([[], 1, null]);
  });

  it("tells the other tabs again once a sign-in the server would not end is removed", async () => {
    store(session(A, 3600));
    const busy = (async () => new Response("{}", { status: 503 })) as typeof fetch;
    const signals: [string, number][] = [];
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === TAB_SIGNAL_KEY) signals.push([(JSON.parse(v) as { type: string }).type, names().length]);
      real.call(this, k, v);
    });
    expect(await signOutHere(client(busy).auth, A)).toBe("leaving");
    expect([names(), signals]).toEqual([[], [["leaving", 1], ["leaving", 0]]]);
  });

  it("offline with a session that is still valid", async () => {
    store(session(A, 3600));
    expect(await signOutHere(client(offline).auth, A)).toBe("leaving");
    expect([names(), await nextUser()]).toEqual([[], null]);
  });

  it.each([["expired", -60], ["valid", 3600]])("leaves another account's %s session alone", async (_n, expiresIn) => {
    store(session(B, expiresIn));
    expect(await signOutHere(client(offline).auth, A)).toBe("leaving");
    expect([names(), await nextUser()]).toEqual([[KEY], B]);
  });

  it("removes a stored session that cannot be read", async () => {
    document.cookie = `${KEY}=base64-bm90IGpzb24; Path=/; Secure`;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await signOutHere(client(offline).auth, A)).toBe("leaving"); expect(names()).toEqual([]);
  });

  it.each([["expired", -60], ["valid", 3600]])("a server that never answers does not hold up an %s sign-out", async (_n, expiresIn) => {
    store(session(A, expiresIn));
    const silent = (() => new Promise((resolve) => unanswered.push(() => resolve(new Response("{}", { status: 400 }))))) as typeof fetch;
    expect(await signOutHere(client(silent).auth, A)).toBe("leaving");
    expect([names(), await nextUser()]).toEqual([[], null]);
  });

  it("an auth client that throws does not keep the sign-in", async () => {
    store(session(A, -60));
    const fail = async () => { throw new Error("Auth session missing!"); };
    expect(await signOutHere({ getSession: fail, signOut: fail }, A)).toBe("leaving"); expect(names()).toEqual([]);
  });

  it("with nothing stored and no answer from the auth client, sign-out is not reported as done", async () => {
    const fail = async () => { throw new Error("unavailable"); };
    expect(await signOutHere({ getSession: fail, signOut: fail }, A)).toBe("blocked");
  });

  it("someone who signs in from another tab during the check stays signed in", async () => {
    store(session(A, -60));
    const auth = { getSession: async () => ({ data: { session: null } }), signOut: async () => ({ error: null }) };
    const read = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
    let reads = 0;
    vi.spyOn(document, "cookie", "get").mockImplementation(() => {
      const value = read.get!.call(document) as string;
      // Right after the owner's cookies were read, the other tab writes its own.
      if ((reads += 1) === 2) store(session(B, 3600));
      return value;
    });
    expect(await signOutHere(auth, A)).toBe("leaving"); vi.restoreAllMocks();
    expect(await nextUser()).toBe(B);
  });
});

describe("whose sign-in the phone still holds", () => {
  it("names nobody when the browser blocks cookies", () => {
    const blocked = vi.spyOn(document, "cookie", "get").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    expect(storedSessionUser()).toBeNull(); blocked.mockRestore();
  });

  it("names the owner of an expired sign-in in one cookie or several, and nobody without one", () => {
    project += 1; URL_ = `https://p${project}.supabase.co`; KEY = `sb-p${project}-auth-token`; vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
    expect(storedSessionUser()).toBeNull();
    store(session(A, -60, 9000)); expect(names().length).toBeGreaterThan(2); expect(storedSessionUser()).toBe(A);
    for (const n of names()) document.cookie = `${n}=; Path=/; Max-Age=0; Secure`;
    store(session(B, -60)); expect(storedSessionUser()).toBe(B);
  });
});
