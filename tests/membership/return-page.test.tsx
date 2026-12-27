// @vitest-environment jsdom
/** The page after the payment page: it says only what the server says, never what the address says. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BillingReturnPage from "@/app/billing/return/page";
import RefundPolicy from "@/components/billing/RefundPolicy";
import { ACCOUNT_HEADER, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const NOT_FOUND = "NOT_FOUND";
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error(NOT_FOUND); } }));

type Answer = { status?: number; body?: unknown } | "offline";
type Shown = { status: string; effectiveUntil: string | null; cancelAtPeriodEnd: boolean; features: string[] };
const free = { tier: "free", status: "free", effectiveUntil: null, cancelAtPeriodEnd: false, features: [], revision: 0 };
const pending = { ...free, status: "pending" };
const active = { ...free, tier: "individual", status: "active", effectiveUntil: "2027-02-14T12:00:00.000Z",
  features: ["advanced_reports"], revision: 1 };
const suspended = { ...active, status: "suspended", effectiveUntil: null, features: [] };

let answers: Answer[] = [];
const fetched = vi.fn(async (_url: string, _init?: RequestInit) => {
  const next = answers.length > 1 ? answers.shift()! : answers[0];
  if (next === "offline") throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify(next.body ?? {}), { status: next.status ?? 200 });
});
const say = (...list: (Answer | Shown)[]) => {
  answers = list.map((a) => (a !== "offline" && "features" in a ? { body: a } : a as Answer));
};
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1_000));
const open = async () => { render(<BillingReturnPage />); await pass(0); };
const title = () => screen.getByRole("heading", { level: 2 }).textContent;
const text = () => document.body.textContent ?? "";

beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.useFakeTimers(); fetched.mockClear(); vi.stubGlobal("fetch", fetched); bindAccount(TEST_USER); });
afterEach(() => {
  cleanup(); unbindAccount(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); window.history.replaceState(null, "", "/");
});

describe("before the payment event", () => {
  it("waits, whatever the address claims", async () => {
    window.history.replaceState(null, "", "/billing/return?paid=1&status=active&session_id=cs_test_1");
    say(pending); await open();
    expect(title()).toBe("Waiting for confirmation");
    expect(text()).not.toMatch(/membership is on|cs_test_1/i);
    expect(screen.queryByRole("link", { name: /advanced report/i })).toBeNull();
    expect(fetched.mock.calls[0][0]).toBe("/api/billing/membership");
    expect(new Headers(fetched.mock.calls[0][1]?.headers).get(ACCOUNT_HEADER)).toBe(TEST_USER);
  });

  it("stops reading after a few minutes, says so, and starts again on request", async () => {
    say(pending); await open(); await pass(300);
    expect(title()).toBe("Still waiting for confirmation");
    expect(text()).toContain("don't pay a second time");
    const reads = fetched.mock.calls.length;
    await pass(600);
    expect(fetched.mock.calls.length).toBe(reads);
    say(active);
    // A plain link: it loads this page from the start.
    expect(screen.getByRole("link", { name: "Check again" }).getAttribute("href")).toBe("/billing/return");
    cleanup(); await open();
    expect(title()).toBe("Your membership is on");
  });

  it("stops reading when the page is left", async () => {
    say(pending); await open(); cleanup(); await pass(300);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe("after the payment event", () => {
  it("turns from waiting to on, offers the report and stops reading", async () => {
    say(pending, pending, active); await open();
    expect(title()).toBe("Waiting for confirmation");
    await pass(5);
    expect(title()).toBe("Your membership is on");
    expect(text()).toContain("Paid until February 14, 2027");
    expect(screen.getByRole("link", { name: "Open your advanced report" }).getAttribute("href")).toBe("/reports/advanced");
    await pass(300);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it.each([["free", free], ["paused", suspended]])("does not take one %s answer, read while the payment is being stored, as final", async (_n, between) => {
    say(pending, between, active); await open(); await pass(2);
    expect(title()).toBe("Waiting for confirmation");
    await pass(3);
    expect(title()).toBe("Your membership is on");
  });

  it("goes on through a lost connection", async () => {
    say("offline", { status: 500 }, active); await open();
    expect(title()).toBe("Waiting for confirmation");
    await pass(5);
    expect(title()).toBe("Your membership is on");
  });

  it.each([
    ["an ending membership", { ...active, cancelAtPeriodEnd: true }, "Your membership is on", "does not renew."],
    ["a failed renewal", { ...active, status: "grace" }, "Your last payment did not go through", "On until February 14, 2027"],
    ["a refund", suspended, "Your membership is paused", "was refunded"],
    ["an ended membership", { ...suspended, status: "expired" }, "Your membership has ended", "before you pay a second time"],
  ])("names %s", async (_n, answer, heading, words) => {
    say(answer); await open(); await pass(2);
    expect(title()).toBe(heading);
    expect(text()).toContain(words);
  });
});

describe("without a payment event", () => {
  it("says that there is nothing to confirm and shows the plans", async () => {
    say(free); await open(); await pass(2);
    expect(title()).toBe("No payment to confirm");
    expect(screen.getByRole("link", { name: "See the plans" }).getAttribute("href")).toBe("/pricing");
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["signed out", { status: 401 }, "Sign in to see your membership"],
    ["switched off", { status: 404 }, "Membership is not available right now"],
  ])("%s: ends at once", async (_n, answer, heading) => {
    say(answer); await open(); await pass(300);
    expect(title()).toBe(heading);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("never turns an unreadable answer into a membership, and repeats nothing from an error", async () => {
    say({ body: { ...active, status: "paid" } }, { status: 500, body: { error: "marker@example.com" } }); await open(); await pass(300);
    expect(title()).toBe("We could not check your membership");
    expect(text()).not.toContain("marker@example.com");
  });
});

describe("the pages themselves", () => {
  const pages = [
    ["/billing/return", () => import("@/app/billing/return/page")],
    ["/refunds", () => import("@/app/refunds/page")],
  ] as const;
  it.each(pages)("%s is not there while membership is off or in a preview", async (_path, load) => {
    const { default: Page } = await load(); fetched.mockClear();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect(() => Page()).toThrow(NOT_FOUND);
    vi.stubEnv("VERCEL_ENV", "preview"); vi.stubEnv("MEMBERSHIP_ENABLED", "1");
    expect(() => Page()).toThrow(NOT_FOUND);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(Page()).toBeTruthy();
    expect(fetched).not.toHaveBeenCalled();
  });

  it("the refund page marks every text that the owner still has to write", () => {
    render(<RefundPolicy />);
    expect(screen.getByText(/This page is not final/)).toBeTruthy();
    const open = [...document.querySelectorAll("p")].filter((p) => p.textContent?.startsWith("["));
    expect(open).toHaveLength(2);
    expect(screen.getAllByText("Placeholder: owner to write")).toHaveLength(open.length);
  });
});
