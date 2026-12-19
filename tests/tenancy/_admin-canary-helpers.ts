/** Shared helpers for Slice 5 admin-*.test.ts canary suites (reuses _admin-helpers.ts). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { HAS_BRANCH, HAS_DB, adminClient, anonClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { LOCAL_READY, authReq, cookieFor, createAccountPool, mustInsert, rowsOf, setLocalPublicEnv, type LocalAccount }
  from "./_admin-helpers";
import { accountSnapshot, purge } from "./seed";
import { assertLocalTargets } from "./target-guard";

export { HAS_BRANCH, HAS_DB, LOCAL_READY, accountSnapshot, adminClient, anonClient, authReq, cookieFor, ensureUser,
  mustInsert, purge, resetRateLimits, rowsOf, runSql, setLocalPublicEnv, userClient, type LocalAccount, type TestUser };
export type LocalCtx = { admin: SupabaseClient; a: LocalAccount; b: LocalAccount };
export type PairCtx = { a: TestUser; b: TestUser; asA: SupabaseClient; asB: SupabaseClient; aCookie: string; bCookie: string };
export async function must<T extends { error: { message: string } | null }>(p: PromiseLike<T>, label = "db"): Promise<T> {
  const res = await p; if (res.error) throw new Error(`${label}: ${res.error.message}`); return res;
}
export function localPair(prefix: string, routeAdmin: { client: SupabaseClient | null },
  setup?: (c: LocalCtx) => Promise<void>, teardown?: () => Promise<void> | void): LocalCtx {
  const pool = createAccountPool(prefix), c = {} as LocalCtx;
  beforeAll(async () => {
    setLocalPublicEnv(); c.admin = adminClient(); routeAdmin.client = c.admin;
    [c.a, c.b] = await Promise.all([pool.create("a"), pool.create("b")]);
    if (setup) await setup(c);
  });
  afterAll(async () => { if (teardown) await teardown(); await pool.cleanup(); });
  return c;
}
export function pair(opts: { purge?: boolean; clients?: boolean; cookies?: boolean; point?: boolean; unstub?: boolean;
  setup?: (c: PairCtx) => Promise<void>; teardown?: (c: PairCtx) => Promise<void> | void } = {}): PairCtx {
  const c = {} as PairCtx;
  beforeAll(async () => {
    assertLocalTargets(); if (opts.cookies || opts.point) pointRequestClientAtBranch();
    [c.a, c.b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    if (opts.purge) await purge([c.a.id, c.b.id]);
    if (opts.clients || opts.cookies) [c.asA, c.asB] = await Promise.all([userClient(c.a), userClient(c.b)]);
    if (opts.cookies) [c.aCookie, c.bCookie] = await Promise.all([sessionCookieFor(c.asA), sessionCookieFor(c.asB)]);
    if (opts.setup) await opts.setup(c);
  });
  afterAll(async () => {
    if (opts.unstub) { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
    if (opts.teardown) await opts.teardown(c);
    if (opts.purge && c.a && c.b) await purge([c.a.id, c.b.id]);
  });
  return c;
}
export const cronEnv = (secret: string): void => {
  beforeEach(() => { resetRateLimits(); vi.stubEnv("CRON_SECRET", secret); }); afterAll(() => vi.unstubAllEnvs());
};
export const cronReq = (path: string, secret?: string, method = secret ? "POST" : "GET") =>
  new Request(`https://app.test${path}`, { method, ...(secret ? { headers: { authorization: `Bearer ${secret}` } } : {}) });
export function purgeCanarySuite(spec: {
  path: string; GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response>; table: string; idCol: string;
  days: [number, number]; label: string; insert: (owner: string, days: number) => string;
  clear: (a: TestUser, b: TestUser) => void; checkBody: (body: Record<string, unknown>) => void;
  beforePost?: (b: TestUser) => () => void;
}): void {
  const secret = `tenancy-${crypto.randomUUID()}`;
  const c = pair({ setup: async ({ a, b }) => spec.clear(a, b), teardown: ({ a, b }) => spec.clear(a, b) });
  cronEnv(secret);
  it("refuses a caller without the cron secret and deletes nothing", async () => {
    const old = spec.insert(c.a.id, spec.days[0]);
    expect((await spec.GET(cronReq(spec.path))).status).toBe(401);
    expect(runSql(`select count(*) from public.${spec.table} where ${spec.idCol} = '${old}'`)).toBe("1");
  });
  it(spec.label, async () => {
    const [oldA, oldB, canary] = [spec.insert(c.a.id, spec.days[0]), spec.insert(c.b.id, spec.days[1]), spec.insert(c.b.id, 2)];
    const verifyExtra = spec.beforePost?.(c.b), res = await spec.POST(cronReq(spec.path, secret));
    expect(res.status).toBe(200); spec.checkBody(await res.json() as Record<string, unknown>);
    expect(runSql(`select coalesce(string_agg(${spec.idCol}::text, ','), '') from public.${spec.table}
      where ${spec.idCol} in ('${oldA}', '${oldB}', '${canary}')`)).toBe(canary);
    verifyExtra?.();
  });
}
export const sortedRows = async (table: string, userId: string, cols = "*", admin = adminClient()): Promise<string[]> =>
  (await rowsOf(table, userId, cols, admin)).map((r) => JSON.stringify(r)).sort();
export const seedTarget = (userId: string, effectiveFrom: string, kcal: number,
  o: { protein?: number; fat?: number; carbs?: number; rev?: number; extra?: Record<string, unknown> } = {},
  admin = adminClient()) => {
  const { protein = 100, fat = 70, carbs = 200, rev, extra = {} } = o, macros = { kcal, protein, fat, carbs };
  return mustInsert("target_profiles", { user_id: userId, effective_from: effectiveFrom, ...(rev !== undefined ? { rev } : {}),
    kcal_train: kcal, kcal_rest: kcal, authored_by: "user", mode: "grams", protein_g_min: protein, protein_g: protein,
    fat_g: fat, carb_g: carbs, training_macros: macros, rest_macros: macros, ...extra }, admin);
};
export async function snapB(bId: string, fn: () => Promise<void>): Promise<void> {
  const before = accountSnapshot(bId);
  await fn();
  expect(accountSnapshot(bId)).toEqual(before);
}
export const seedAiCanary = (userId: string, purpose: string, canary: string) => mustInsert("ai_calls", {
  user_id: userId, purpose, provider: "tenancy", model_id: canary, sdk_version: "1", status: "ok", cost_estimate: 999, error: canary,
});
export async function expectAiIsolated<T>(aId: string, bId: string, canary: string,
  checkB: () => Promise<unknown>, runA: () => Promise<T>, checkA: (val: T) => void): Promise<void> {
  await checkB();
  const before = accountSnapshot(bId), aBefore = (await rowsOf("ai_calls", aId)).length;
  checkA(await runA());
  const aAfter = await rowsOf("ai_calls", aId);
  expect(aAfter).toHaveLength(aBefore + 1); expect(JSON.stringify(aAfter)).not.toContain(canary);
  expect(accountSnapshot(bId)).toEqual(before);
}
