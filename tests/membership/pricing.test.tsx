// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }) }));
vi.mock("next/navigation", () => ({ notFound: nav.notFound, usePathname: () => "/pricing", useRouter: () => ({ replace: vi.fn() }) }));
const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/supabase/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/client")>()), browserClient: () => ({ auth }),
}));
const claims = vi.hoisted(() => vi.fn(async () => ({ data: null })));
vi.mock("@supabase/ssr", async (orig) => ({
  ...(await orig<typeof import("@supabase/ssr")>()), createServerClient: () => ({ auth: { getClaims: claims } }),
}));

const readPrice = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()), stripeProvider: () => ({ price: readPrice }),
}));

const arrivals = vi.hoisted(() => ({ headers: new Headers(), tasks: [] as (() => Promise<void>)[], record: vi.fn(), refer: vi.fn(), user: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => arrivals.headers }));
vi.mock("@/lib/server/after-response", () => ({ afterResponse: (task: () => Promise<void>) => { arrivals.tasks.push(task); } }));
vi.mock("@/lib/server/page-user", () => ({ pageUserId: arrivals.user }));
vi.mock("@/lib/server/business/attribution", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/business/attribution")>()), recordArrival: arrivals.record,
}));
vi.mock("@/lib/server/business/referrals", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/business/referrals")>()), recordReferral: arrivals.refer,
}));

import PricingPage from "@/app/pricing/page";
import Pricing from "@/components/billing/Pricing";
import { isAuthExempt } from "@/components/AuthGate";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { safePath } from "@/lib/supabase/client";
import middleware from "@/middleware";
import { forgetPlanPrices } from "@/lib/server/billing/plan-price";

const USER = "11111111-1111-4111-8111-111111111111";
const EMAIL = "marker-visitor@example.com";
const PAY = "https://pay.example/session";
const RETURN = "/pricing?plan=individual";
const assign = vi.fn(), fetchMock = vi.fn();
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = (id: string | null, error: unknown = null) =>
  auth.getSession.mockResolvedValue({ data: { session: id ? { user: { id, email: EMAIL } } : null }, error });
const buyButton = () => screen.getByRole("button", { name: /Choose Individual|Continue to payment/ }) as HTMLButtonElement;
const press = () => act(async () => { fireEvent.click(buyButton()); });
const sent = (n: number) => {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit];
  return { url, method: init.method, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, string> };
};
const page = async (query: Record<string, string> = {}) => render(await PricingPage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  forgetPlanPrices(); vi.spyOn(console, "error").mockImplementation(() => {});
  readPrice.mockReset().mockResolvedValue({ amountMinor: 123_456, currency: "USD", interval: "month", intervalCount: 1 });
  arrivals.tasks.length = 0; arrivals.record.mockReset(); arrivals.refer.mockReset(); arrivals.user.mockReset().mockResolvedValue(null);
  unbindAccount();
  session(USER); fetchMock.mockReset().mockResolvedValue(answer(200, { url: PAY })); assign.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, href: "https://app.test/pricing", assign });
  vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("MEMBERSHIP_ENABLED", "1");
  vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_test1"); vi.stubEnv("STRIPE_PRICE_HOUSEHOLD", "price_test2");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the pricing page", () => {
  it.each([["", "production"], ["0", "production"], ["1", "preview"]])("is not found with the switch at %j in %s", async (on, env) => {
    vi.stubEnv("MEMBERSHIP_ENABLED", on); vi.stubEnv("VERCEL_ENV", env);
    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(readPrice).not.toHaveBeenCalled();
  });

  it("compares the two plans and offers no household plan, even with a price set for it", async () => {
    const { container } = await page();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Pricing", "Free", "Individual"]);
    expect(screen.getByRole("region", { name: "Individual" }).textContent).toContain("Advanced reports");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(container.textContent).not.toMatch(/household|shared planning|price_/i);
  });

  it.each(["", "not-a-price", "price_test2"])("says that the plan cannot be bought when its price is %j", async (price) => {
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", price);
    await page({ plan: "individual" });
    expect(screen.getByText("This plan cannot be bought yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(readPrice).not.toHaveBeenCalled();
  });

  it("shows what the price that is charged costs", async () => {
    await page();
    expect(readPrice.mock.calls).toEqual([["price_test1"]]);
    const text = screen.getByRole("region", { name: "Individual" }).textContent;
    expect(text).toContain("$1,234.56 per month"); expect(text).toContain("It renews until you cancel.");
  });

  it("points to the payment page when the price cannot be read, and still sells the plan", async () => {
    readPrice.mockRejectedValue(new Error("marker-provider-text"));
    const { container } = await page();
    expect(container.textContent).toContain("The payment page shows the price and how often it renews before you pay.");
    expect(container.textContent).not.toMatch(/\$|marker/); expect(buyButton().disabled).toBe(false);
  });

  it("goes on with the purchase only for the plan that is for sale", async () => {
    await page({ plan: "individual" });
    expect(buyButton().textContent).toContain("Continue to payment");
    expect(fetchMock).not.toHaveBeenCalled();
    cleanup(); await page({ plan: "household" });
    expect(buyButton().textContent).toContain("Choose Individual");
  });
});

describe("the purchase", () => {
  it("asks the server for a checkout in the name of the signed-in account and opens its address", async () => {
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    const call = sent(0);
    expect([call.url, call.method, call.headers.get("x-smc-account")]).toEqual(["/api/billing/checkout", "POST", USER]);
    expect(call.body).toEqual({ tier: "individual", requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(EMAIL);
    expect(assign.mock.calls).toEqual([[PAY]]);
    expect(buyButton().disabled).toBe(true);
  });

  it("binds the account for the call only, and keeps one that the app has bound", async () => {
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect([sent(0).headers.get("x-smc-account"), currentAccountOrNull()]).toEqual([USER, null]);
    cleanup(); const app = bindAccount(USER);
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect([fetchMock.mock.calls.length, currentAccountOrNull()]).toEqual([2, app]);
  });

  it("does not buy for another account than the one that the app has open", async () => {
    bindAccount("22222222-2222-4222-8222-222222222222");
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(fetchMock).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("sends a signed-out visitor through sign-in and back to the purchase, without a request", async () => {
    session(null); render(<Pricing available price={null} back="?plan=individual" chosen={false} />); await press();
    const target = new URL(String(assign.mock.calls[0][0]), "https://app.test");
    expect([target.pathname, target.searchParams.get("next")]).toEqual(["/sign-in", RETURN]);
    expect(safePath(target.searchParams.get("next"))).toBe(RETURN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does the same when the server no longer accepts the sign-in", async () => {
    fetchMock.mockResolvedValue(answer(401, { error: "sign_in" }));
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(assign.mock.calls).toEqual([[`/sign-in?next=${encodeURIComponent(RETURN)}`]]);
  });

  it("keeps a visitor with a lost connection on the page", async () => {
    session(null, new AuthRetryableFetchError("offline", 0));
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(screen.getByRole("alert").textContent).toMatch(/could not be opened/);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    [409, "already_member", /already has a membership/], [404, "not_available", /cannot be bought right now/],
    [429, "rate_limited", /Too many tries/], [502, "provider_unavailable", /could not be opened/], [500, "internal", /could not be opened/],
  ])("explains %i %s in plain words and lets the visitor try again", async (status, error, text) => {
    fetchMock.mockResolvedValue(answer(status, { error, message: "raw server text" }));
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(screen.getByRole("alert").textContent).toMatch(text);
    expect(document.body.textContent).not.toContain("raw server text");
    expect([assign.mock.calls.length, buyButton().disabled]).toEqual([0, false]);
  });

  it("repeats a request with the same key, and takes a new key once the server refuses it", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(answer(400, { error: "invalid_request" })).mockResolvedValueOnce(answer(200, { url: PAY }));
    render(<Pricing available price={null} back="?plan=individual" chosen />);
    await press(); await press(); await press();
    const keys = [0, 1, 2].map((n) => sent(n).body.requestKey);
    expect(keys[1]).toBe(keys[0]); expect(keys[2]).not.toBe(keys[0]);
    expect(assign.mock.calls).toEqual([[PAY]]);
  });

  it.each(["javascript:alert(1)", "http://pay.example", undefined])("never opens the address %j", async (url) => {
    fetchMock.mockResolvedValue(answer(200, { url }));
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(assign).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("frees the button when the browser brings the page back", async () => {
    render(<Pricing available price={null} back="?plan=individual" chosen />); await press();
    expect(buyButton().disabled).toBe(true);
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    await waitFor(() => expect(buyButton().disabled).toBe(false));
  });
});

describe("counting visits", () => {
  const CAMPAIGN = `campaign_${"a1".repeat(16)}`;
  const count = async () => { for (const task of arrivals.tasks) await task(); return arrivals.record.mock.calls.map(([a]) => a); };

  it.each([null, USER])("counts one arrival after the answer, for the account %j", async (userId) => {
    arrivals.user.mockResolvedValue(userId);
    await page({ campaign: CAMPAIGN });
    expect(arrivals.record).not.toHaveBeenCalled();
    expect(await count()).toEqual([{ headers: expect.any(Headers), campaign: CAMPAIGN, userId }]);
  });

  it("counts nothing for a sign-in that cannot be read, or with membership off", async () => {
    arrivals.user.mockResolvedValue(undefined); await page({ campaign: CAMPAIGN });
    expect(await count()).toEqual([]);
    arrivals.tasks.length = 0; vi.stubEnv("MEMBERSHIP_ENABLED", "");
    await expect(page()).rejects.toThrow("NOT_FOUND"); expect(arrivals.tasks).toEqual([]);
  });

  it.each([[CAMPAIGN, `${RETURN}&campaign=${CAMPAIGN}`], ["marker free text", RETURN]])(
    "keeps the campaign %j through sign-in only when it is well formed", async (campaign, next) => {
      session(null); await page({ campaign }); await press();
      expect(assign.mock.calls).toEqual([[`/sign-in?next=${encodeURIComponent(next)}`]]);
      expect(safePath(next)).toBe(next);
    });
});

describe("partner links", () => {
  const terms = (validUntil: number) => vi.stubEnv("PARTNER_TERMS", JSON.stringify([
    { partnerRef: "example-partner", agreementRef: "example-terms", rateBps: 1_000, holdDays: 30, validUntil }]));
  const run = async () => { for (const task of arrivals.tasks) await task(); return arrivals.refer.mock.calls; };

  it.each([null, USER])("hands the partner on after the answer, for the account %j", async (userId) => {
    arrivals.user.mockResolvedValue(userId);
    await page({ partner: "example-partner" });
    expect(arrivals.refer).not.toHaveBeenCalled();
    expect(await run()).toEqual([[{ partner: "example-partner", userId }]]);
    expect(arrivals.record).toHaveBeenCalledTimes(1);
  });

  it("notes nothing for a sign-in that cannot be read", async () => {
    arrivals.user.mockResolvedValue(undefined); await page({ partner: "example-partner" });
    expect(await run()).toEqual([]);
  });

  it.each([
    ["example-partner", 60_000, "&partner=example-partner"], ["example-partner", -60_000, ""],
    ["another-partner", 60_000, ""], ["marker free text", 60_000, ""],
  ])("keeps the partner %j with terms that end in %i ms through sign-in as %j", async (partner, left, kept) => {
    terms(Date.now() + left); session(null); await page({ partner }); await press();
    expect(assign.mock.calls).toEqual([[`/sign-in?next=${encodeURIComponent(RETURN + kept)}`]]);
    expect(safePath(RETURN + kept)).toBe(RETURN + kept);
  });

  it("keeps the campaign and the partner together", async () => {
    const campaign = `campaign_${"a1".repeat(16)}`;
    terms(Date.now() + 60_000); session(null); await page({ campaign, partner: "example-partner" }); await press();
    const next = `${RETURN}&campaign=${campaign}&partner=example-partner`;
    expect(assign.mock.calls).toEqual([[`/sign-in?next=${encodeURIComponent(next)}`]]);
  });
});

describe("public routes", () => {
  it("opens pricing and refunds, and nothing below or beside them", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
    const location = async (path: string) => (await middleware(new NextRequest(`https://app.test${path}`))).headers.get("location");
    for (const path of ["/pricing", "/refunds"]) expect([await location(path), isAuthExempt(path)]).toEqual([null, true]);
    expect(claims).not.toHaveBeenCalled();
    for (const path of ["/billing/return", "/pricing/extra", "/pricingx", "/refunds/extra"]) {
      expect([new URL(await location(path) ?? "").pathname, isAuthExempt(path)]).toEqual(["/sign-in", false]);
    }
  });
});
