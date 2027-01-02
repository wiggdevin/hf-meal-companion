// D1 §1.2–§1.3 onboarding route gate, v2 flag gate, and profile pilot gate.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gateForDisposition, gateRedirect } from "@/components/AuthGate";
import {
  ONBOARDING_CUTOVER, accountDisposition, isExistingAccount, readAccountOnboardingRow,
} from "@/lib/profile/onboarding-state";
import { profilePilotEnabled } from "@/lib/server/profile-pilot";

vi.mock("@/components/Onboarding/ConversationalOnboarding", () => ({
  default: () => createElement("div", { "data-testid": "onboarding-v2" }),
}));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: () => createElement("div", { "data-testid": "onboarding-form" }),
}));

const ORIGINAL_FLAG = process.env.NEXT_PUBLIC_CHAT_ONBOARDING;
afterEach(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.NEXT_PUBLIC_CHAT_ONBOARDING;
  else process.env.NEXT_PUBLIC_CHAT_ONBOARDING = ORIGINAL_FLAG;
  vi.resetModules();
});
const serverWith = (maybeSingle: () => Promise<unknown>) =>
  ({ from: () => ({ select: () => ({ maybeSingle }) }) }) as unknown as Parameters<typeof readAccountOnboardingRow>[0];

describe("onboarding gates", () => {
  it("classifies cutover, pre/post-cutover, completed, and row-less accounts", () => {
    expect([ONBOARDING_CUTOVER, isExistingAccount(ONBOARDING_CUTOVER)]).toEqual(["2026-09-19T18:20:00Z", true]);
    expect(accountDisposition({ first_opened_at: ONBOARDING_CUTOVER, onboarded_at: null })).toBe("invite");
    const pre = accountDisposition({ first_opened_at: "2026-09-19T18:19:59.999Z", onboarded_at: null });
    const post = accountDisposition({ first_opened_at: "2026-09-19T18:20:00.001Z", onboarded_at: null });
    const done = accountDisposition({ first_opened_at: "2026-09-19T18:20:00.001Z", onboarded_at: "2026-09-19T18:25:00.000Z" });
    expect([pre, gateRedirect(gateForDisposition(pre), "/")]).toEqual(["invite", null]);
    expect([post, gateRedirect(gateForDisposition(post), "/"), gateRedirect(gateForDisposition(post), "/onboarding")])
      .toEqual(["force", "/onboarding", null]);
    expect([done, gateRedirect(gateForDisposition(done), "/settings")]).toEqual(["none", null]);
    expect(accountDisposition({ first_opened_at: "2026-09-20T12:00:00.000Z", onboarded_at: "2026-09-20T12:05:00.000Z" }))
      .toBe("none");
    expect([accountDisposition(null), gateForDisposition("force"), gateForDisposition("invite"), gateForDisposition("none")])
      .toEqual(["force", "onboarding", "in", "in"]);
  });

  it.each([
    ["missing first_opened_at", { onboarded_at: null }], ["null first_opened_at", { first_opened_at: null, onboarded_at: null }],
    ["unparsable first_opened_at", { first_opened_at: "not-a-date", onboarded_at: null }],
    ["non-string first_opened_at", { first_opened_at: 1_789_837_200_000, onboarded_at: null }],
    ["cutover boundary", { first_opened_at: ONBOARDING_CUTOVER, onboarded_at: null }],
    ["missing onboarded_at", { first_opened_at: "2026-09-20T12:00:00.000Z" }],
    ["unparsable onboarded_at", { first_opened_at: "2026-09-20T12:00:00.000Z", onboarded_at: "not-a-date" }],
    ["non-string onboarded_at", { first_opened_at: "2026-09-20T12:00:00.000Z", onboarded_at: 1 }],
  ])("grandfathers a row with %s", (_label, row) => { expect(accountDisposition(row)).toBe("invite"); });

  it("distinguishes absent row from read failure, scopes by user id, and checks v2/pilot flags", async () => {
    const row = { first_opened_at: "2026-09-20T12:00:00.000Z", onboarded_at: "2026-09-20T12:05:00.000Z" };
    expect(await readAccountOnboardingRow(serverWith(async () => ({ data: row })))).toEqual(row);
    expect(await readAccountOnboardingRow(serverWith(async () => ({ data: null })))).toBeNull();
    expect(await readAccountOnboardingRow(serverWith(async () => { throw new Error("offline"); }))).toBeUndefined();
    expect(await readAccountOnboardingRow(serverWith(async () => ({ data: null, error: new Error("denied") })))).toBeUndefined();
    const eq = vi.fn(() => ({ maybeSingle: async () => ({ data: null }) }));
    const scoped = { from: () => ({ select: () => ({ eq, maybeSingle: async () => ({ data: {} }) }) }) };
    expect(await readAccountOnboardingRow(scoped, "user-a")).toBeNull();
    expect(eq).toHaveBeenCalledWith("user_id", "user-a");

    const renderPage = async (val?: string) => {
      if (val === undefined) delete process.env.NEXT_PUBLIC_CHAT_ONBOARDING;
      else process.env.NEXT_PUBLIC_CHAT_ONBOARDING = val;
      vi.resetModules();
      const { default: OnboardingPage } = await import("@/app/onboarding/page");
      return renderToStaticMarkup(createElement(OnboardingPage));
    };
    const unset = await renderPage(undefined);
    expect([unset.includes("onboarding-v2"), unset.includes("onboarding-form")]).toEqual([true, false]);
    const blank = await renderPage("");
    expect([blank.includes("onboarding-v2"), blank.includes("onboarding-form")]).toEqual([true, false]);
    for (const v of ["0", "true", "garbage"]) expect(await renderPage(v)).toContain("onboarding-form");
    const on = await renderPage("1");
    expect([on.includes("onboarding-v2"), on.includes("onboarding-form")]).toEqual([true, false]);

    const USER = "11111111-1111-4111-8111-111111111111";
    expect(profilePilotEnabled(USER)).toBe(false);
    vi.resetModules();
    vi.doMock("@/lib/server/auth", async (orig) => ({
      ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(async () => ({ client: {}, userId: USER })),
    }));
    const { GET } = await import("@/app/api/onboarding/profile-pilot/route");
    const res = await GET(new Request("http://test/api/onboarding/profile-pilot"));
    expect([res.status, await res.json(), res.headers.get("Cache-Control")])
      .toEqual([200, { enabled: false }, "private, no-store"]);
    vi.doUnmock("@/lib/server/auth");
  });
});
