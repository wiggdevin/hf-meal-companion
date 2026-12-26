/** The billing page: only for the caller's own stored customer, whatever the request says. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { BillingProviderError } from "@/lib/server/billing/stripe";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { fakeBillingDb, type BillingTables } from "../helpers/checkout-fakes";
import { jsonReq, type DbResult, type QueryState } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: null as unknown, provider: null as unknown, touched: [] as string[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { ctx.touched.push("admin"); return ctx.admin; } }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { ctx.touched.push("provider"); if (!ctx.provider) throw new BillingProviderError("key_missing"); return ctx.provider; },
}));
const [{ requireUser }, { POST }] = await Promise.all([import("@/lib/server/auth"), import("@/app/api/billing/portal/route")]);

const [USER, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22"];
const portal = vi.fn();
let tables: BillingTables;
let before: (q: QueryState) => DbResult | undefined | void;

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("MEMBERSHIP_ENABLED", "1");
  vi.stubEnv("VERCEL_ENV", "");
  tables = { billing_checkouts: [], billing_subscriptions: [], billing_customers: [
    { id: "c1", account_id: USER, customer_ref: "cus_mine", mode: "test" },
    { id: "c2", account_id: OTHER, customer_ref: "cus_theirs", mode: "test" },
    { id: "c3", account_id: null, customer_ref: "cus_deleted", mode: "test" },
  ] };
  before = () => undefined;
  portal.mockReset().mockImplementation(async (ref: string) => ({ url: `https://pay.test/${ref}` }));
  Object.assign(ctx, { admin: fakeBillingDb(tables, (q) => before(q)), provider: { portal }, touched: [] });
  vi.mocked(requireUser).mockReset().mockResolvedValue({ userId: USER, client: {} as SupabaseClient });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const post = async (body: unknown = {}, query = "") => {
  const res = await POST(jsonReq(`https://app.test/api/billing/portal${query}`, body));
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  return [res.status, await res.json()] as const;
};
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

describe("POST /api/billing/portal", () => {
  it.each([["unset", undefined, ""], ["not exactly 1", "true", ""], ["on in a preview", "1", "preview"]])(
    "answers 404 before anything is read when the switch is %s", async (_, value, env) => {
      vi.stubEnv("MEMBERSHIP_ENABLED", value);
      vi.stubEnv("VERCEL_ENV", env);
      expect(await post()).toEqual([404, expect.objectContaining({ error: "not_available" })]);
      expect([ctx.touched, vi.mocked(requireUser).mock.calls, portal.mock.calls]).toEqual([[], [], []]);
    });

  it("opens the page of the signed-in account's customer and answers with the address only", async () => {
    expect(await post()).toEqual([200, { url: "https://pay.test/cus_mine" }]);
    vi.mocked(requireUser).mockResolvedValue({ userId: OTHER, client: {} as SupabaseClient });
    expect(await post()).toEqual([200, { url: "https://pay.test/cus_theirs" }]);
  });

  it("takes no customer, account or return address from the request", async () => {
    const asked = { customer: "cus_theirs", customerRef: "cus_theirs", customer_ref: "cus_theirs", userId: OTHER, account_id: OTHER,
      return_url: "https://evil.test" };
    expect(await post(asked, `?${new URLSearchParams(asked)}`)).toEqual([200, { url: "https://pay.test/cus_mine" }]);
    expect(portal.mock.calls).toEqual([["cus_mine"]]);
  });

  it("asks a signed-out caller to sign in", async () => {
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized"));
    expect(await post()).toEqual([401, expect.objectContaining({ error: "sign_in" })]);
    expect(ctx.touched).toEqual([]);
  });

  it("answers 409 for an account that never bought anything", async () => {
    tables.billing_customers.shift();
    expect(await post()).toEqual([409, expect.objectContaining({ error: "no_membership" })]);
    expect(portal).not.toHaveBeenCalled();
  });

  it("answers 502 without a query when the provider is not set up", async () => {
    quiet();
    ctx.provider = null;
    expect(await post()).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    expect(ctx.touched).toEqual(["provider"]);
  });

  it("never sends a customer of the other mode to the provider", async () => {
    quiet();
    tables.billing_customers[0].mode = "live";
    expect(await post()).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    expect(portal).not.toHaveBeenCalled();
  });

  it("reports a failed read as an error, never as an account without a membership", async () => {
    quiet();
    before = () => ({ data: null, error: { code: "57014" } });
    expect((await post())[0]).toBe(500);
    expect(portal).not.toHaveBeenCalled();
  });

  it("puts no account id, customer or address in the answer or the log of a failure", async () => {
    const log = quiet();
    portal.mockRejectedValue(new BillingProviderError("stripe_timeout"));
    const [status, body] = await post();
    expect([status, log.mock.calls.length]).toEqual([502, 1]);
    expect(JSON.stringify([body, log.mock.calls])).not.toMatch(new RegExp(`${USER}|cus_mine|pay\\.test`));
    expect(JSON.stringify(log.mock.calls)).toContain("stripe_timeout");
  });

  it("limits how often one account can ask", async () => {
    for (let i = 0; i < 20; i += 1) expect((await post())[0]).toBe(200);
    expect((await post())[0]).toBe(429);
    expect(portal).toHaveBeenCalledTimes(20);
  });
});
