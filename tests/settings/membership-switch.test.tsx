// @vitest-environment jsdom
/** Settings asks the server about a membership, a household or support messages only while the server has them switched on. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  it.each([["", 0], ["named", 1]])("asks about support messages only while somebody reads them, and with Account open: %j", async (ids, times) => {
    const fetched = vi.fn(async (_url: RequestInfo | URL) => new Response("{}", { status: 404 })), asked = () => fetched.mock.calls.filter(([url]) => String(url).includes("/api/support/"));
    vi.stubGlobal("fetch", fetched);
    render(<CapabilitiesProvider value={readAppCapabilities({ SUPPORT_REVIEWER_USER_IDS: ids })}><SettingsPage /></CapabilitiesProvider>);
    expect(asked()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Account/ })); });
    expect(asked()).toHaveLength(times);
    expect(screen.queryByText("Messages from people")).toBeNull();
  });
});
