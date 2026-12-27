// @vitest-environment jsdom
/** Settings asks the server about a membership or a household only while the server has them switched on. */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/settings/page";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { readAppCapabilities } from "@/lib/capabilities";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { loadedSettings } from "@/tests/helpers/settings-page";

vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => loadedSettings() }));
vi.mock("@/components/settings/use-reminders", () => ({ useReminders: () => ({ answer: null }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }));
beforeEach(() => { unbindAccount(); markAccountReady(bindAccount(TEST_USER)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Settings and the membership switch", () => {
  const on = { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production" };
  it.each([
    ["nothing set", {}, []],
    ["households without membership", { HOUSEHOLD_PLAN_ENABLED: "1", VERCEL_ENV: "production" }, []],
    ["a preview", { ...on, HOUSEHOLD_PLAN_ENABLED: "1", VERCEL_ENV: "preview" }, []],
    ["membership", on, ["/api/billing/membership"]],
    ["membership and households", { ...on, HOUSEHOLD_PLAN_ENABLED: "1" }, ["/api/billing/household", "/api/billing/membership"]],
  ])("%s", async (_name, env, expected) => {
    const fetched = vi.fn(async (_url: RequestInfo | URL) => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", fetched);
    await act(async () => { render(<CapabilitiesProvider value={readAppCapabilities(env)}><SettingsPage /></CapabilitiesProvider>); });
    expect(fetched.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/api/billing/")).sort()).toEqual(expected);
  });
});
