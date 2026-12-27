// Self-serve account deletion route tests (`POST /api/account/delete`, `GET /api/account/delete/enabled`).
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { makeQueryBuilder } from "../server/_helpers";

const mocked = vi.hoisted(() => ({ requireUser: vi.fn(), admin: null as unknown }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocked.requireUser }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocked.admin }));
const { HttpError } = await import("@/lib/server/auth"); const { POST } = await import("@/app/api/account/delete/route");
const { GET } = await import("@/app/api/account/delete/enabled/route");
const { RECENT_SIGN_IN_SECONDS, lastSignInAt } = await import("@/lib/server/account-delete");
const [USER, nowS] = ["11111111-1111-4111-8111-111111111111", () => Math.floor(Date.now() / 1000)];
function fakeAdmin(o: { objects?: string[]; listError?: unknown; rpc?: { data: unknown; error: unknown }; authError?: unknown } = {}) {
  const calls: string[] = []; let objects = [...(o.objects ?? [])];
  mocked.admin = {
    // A database without the social and billing tables.
    from: (table: string) => makeQueryBuilder(() => ({ data: null, error: { code: "PGRST205", message: "no such table" } }), table),
    storage: { from: (bucket: string) => ({
      list: async (p: string) => (calls.push(`list:${bucket}/${p}`),
        o.listError ? { data: null, error: o.listError } : { data: objects.map((name) => ({ name, id: `id-${name}` })), error: null }),
      remove: async (ps: string[]) => (calls.push(`remove:${ps.join(",")}`),
        objects = objects.filter((n) => !ps.includes(`${USER}/${n}`)), { data: [], error: null }),
    }) },
    rpc: vi.fn(async (fn: string, args: unknown) =>
      (calls.push(`rpc:${fn}:${JSON.stringify(args)}`), o.rpc ?? { data: { status: "deleted" }, error: null })),
    auth: { admin: { deleteUser: vi.fn(async (id: string) => (calls.push(`auth:${id}`), { data: null, error: o.authError ?? null })) } },
  };
  return calls;
}
const session = (amr: unknown = [{ method: "otp", timestamp: nowS() - 60 }]) => mocked.requireUser.mockResolvedValue({
  userId: USER, client: { auth: { getClaims: async () => ({ data: { claims: { sub: USER, amr } }, error: null }) } } });
const post = (body: unknown = { confirm: "DELETE" }) => POST(new Request("https://app.test/api/account/delete",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const probe = () => GET(new Request("https://app.test/api/account/delete/enabled"));
const expectErr = async (res: Response, status: number, err: string) =>
  expect([res.status, (await res.json()).error]).toEqual([status, err]);
beforeEach(() => { resetRateLimits(); mocked.requireUser.mockReset(); vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1"); session(); });
afterEach(() => { vi.unstubAllEnvs(); setRateLimitStore(null); vi.restoreAllMocks(); });
it("dark flag returns 404 before auth/db and probe reflects the switch uncached behind auth", async () => {
  vi.stubEnv("ACCOUNT_DELETION_ENABLED", ""); const calls = fakeAdmin();
  await expectErr(await post(), 404, "not_enabled");
  expect([mocked.requireUser.mock.calls.length, calls]).toEqual([0, []]);
  const off = await probe();
  expect([off.status, await off.json(), off.headers.get("Cache-Control")]).toEqual([200, { enabled: false }, "private, no-store"]);
  vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1"); const on = await probe();
  expect([on.status, await on.json()]).toEqual([200, { enabled: true }]);
  vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "production");
  expect(await (await probe()).json()).toEqual({ enabled: true, membership: true });
  vi.stubEnv("ACCOUNT_DELETION_ENABLED", ""); expect(await (await probe()).json()).toEqual({ enabled: false });
  mocked.requireUser.mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
  expect((await probe()).status).toBe(401);
});
it.each([[401, "unauthorized", "Sign in."], [409, "account_mismatch", "Another account."]])(
  "auth failure (%d) deletes nothing", async (status, code, message) => {
    mocked.requireUser.mockRejectedValue(new HttpError(status, code, message));
    expect([(await post()).status, fakeAdmin()]).toEqual([status, []]);
  });
it("limiter fails closed (503) when unavailable and returns 429 on a sixth request", async () => {
  setRateLimitStore({ hit: async () => { throw new Error("rate_limit_hit failed"); } });
  const calls = fakeAdmin(); await expectErr(await post(), 503, "rate_limit_unavailable"); expect(calls).toEqual([]);
  setRateLimitStore(null); fakeAdmin({ rpc: { data: { status: "already_gone" }, error: null } });
  for (let i = 0; i < 5; i += 1) expect((await post()).status).toBe(200);
  expect((await post()).status).toBe(429);
});
it("reauth requires recent amr and typed DELETE confirmation before touching Storage or DB", async () => {
  for (const amr of [[{ method: "otp", timestamp: nowS() - RECENT_SIGN_IN_SECONDS - 5 }], null]) {
    session(amr); const calls = fakeAdmin({ objects: ["a.jpg"] });
    await expectErr(await post(), 401, "reauth_required"); expect(calls).toEqual([]);
  }
  session();
  expect([lastSignInAt({ amr: [{ method: "password", timestamp: 10 }, { method: "otp", timestamp: 20 }] }),
    lastSignInAt({ amr: "nope" }), (await post({})).status, (await post({ confirm: "delete" })).status, fakeAdmin()])
    .toEqual([20, null, 400, 400, []]);
});
it("deletes Storage, RPC, then Auth; stops on Storage failure; and is idempotent", async () => {
  const calls = fakeAdmin({ objects: ["a.jpg", "b.m4a"] }); const res = await post();
  expect([res.status, await res.json(), res.headers.get("Cache-Control"), calls]).toEqual([200, { status: "deleted" }, "no-store",
    [`list:media/${USER}`, `remove:${USER}/a.jpg,${USER}/b.m4a`, `list:media/${USER}`,
      `list:coach-notes/${USER}`, `rpc:delete_account:{"p_user_id":"${USER}"}`, `auth:${USER}`]]);
  const failCalls = fakeAdmin({ listError: { message: "down" } }); await expectErr(await post(), 503, "storage_unavailable");
  expect(failCalls.some((c) => c.startsWith("rpc:") || c.startsWith("auth:"))).toBe(false);
  fakeAdmin({ rpc: { data: { status: "already_gone" }, error: null },
    authError: { status: 404, code: "user_not_found", message: "User not found" } });
  for (const r of [await post(), await post()]) expect([r.status, await r.json()]).toEqual([200, { status: "already_gone" }]);
});
it.each([["42883", "function public.delete_account(uuid) does not exist", 503, "account_deletion_unavailable"],
  ["PGRST202", "function public.delete_account(uuid) does not exist", 503, "account_deletion_unavailable"],
  ["40P01", "deadlock", 502, null]])("RPC error %s (%s) returns %d without reaching Auth delete", async (code, msg, status, errCode) => {
  const calls = fakeAdmin({ rpc: { data: null, error: { code, message: msg } } }); const res = await post();
  if (errCode) await expectErr(res, status, errCode); else expect(res.status).toBe(status);
  expect(calls.some((c) => c.startsWith("auth:"))).toBe(false);
});
it.each(["deleted", "already_gone"])("an Auth admin failure after the removal answered '%s' is logged, not reported as a failed deletion", async (status) => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const rpc = { data: { status }, error: null };
  fakeAdmin({ rpc, authError: { status: 500, code: "unexpected_failure", message: `boom ${USER}` } });
  let res = await post(); expect([res.status, await res.json()]).toEqual([200, { status }]);
  fakeAdmin({ rpc });
  (mocked.admin as { auth: { admin: { deleteUser: Mock } } }).auth.admin.deleteUser.mockRejectedValue(new Error(`offline ${USER}`));
  res = await post(); expect([res.status, await res.json()]).toEqual([200, { status }]);
  expect(logged).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(logged.mock.calls)).toContain("unexpected_failure");
  expect(JSON.stringify(logged.mock.calls)).not.toContain(USER);
});
