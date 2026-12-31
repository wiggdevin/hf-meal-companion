import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AppChrome from "@/components/AppChrome";
import { CapabilitiesProvider, useCapabilities } from "@/components/CapabilitiesProvider";
import { readAppCapabilities, type AppCapabilities } from "@/lib/capabilities";

const nav = vi.hoisted(() => ({ pathname: "/", push: vi.fn(), redirect: vi.fn(() => { throw new Error("redirected"); }) }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => ({ push: nav.push }), redirect: nav.redirect }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "unknown" }));
const ON: AppCapabilities = { coach: true, scan: true, captureMethods: ["photo"] };
const renderChrome = (pathname: string, capabilities: AppCapabilities = ON) =>
  (nav.pathname = pathname, renderToStaticMarkup(<CapabilitiesProvider value={capabilities}><AppChrome /></CapabilitiesProvider>));
const CapabilityProbe = () => <output>{JSON.stringify(useCapabilities())}</output>;

describe("AppChrome route allowlist", () => {
  it.each(["/", "/body", "/body/history", "/foods", "/foods/recipes",
    "/settings", "/settings/profile", "/week", "/community"])("shows the persistent dock on %s", (path) => {
    const m = renderChrome(path);
    expect([m.includes('aria-label="Primary"'), m.includes('aria-label="Open JADOS"'),
      m.includes('aria-label="Ask JADOS"')]).toEqual([true, false, true]);
  });
  // `/coach` is Dash itself: one screen with its own way out.
  it.each(["/coach", "/coach/thread/1", "/sign-in", "/sign-in/help", "/onboarding", "/onboarding/profile", "/foodstuff"])("shows no app chrome on %s", (path) => {
    const m = renderChrome(path);
    expect([m.includes('aria-label="Primary"'), m.includes('aria-label="Open JADOS"')]).toEqual([false, false]);
  });
  it("keeps JADOS's bubble in the fixed dock when coach is off", () => {
    const m = renderChrome("/foods", { ...ON, coach: false });
    expect(['aria-label="Primary"', 'data-dock-assistant="true"', 'aria-label="Ask JADOS"'].every((s) => m.includes(s))).toBe(true);
  });
});
describe("readAppCapabilities & CapabilitiesProvider", () => {
  it.each<[string | undefined, boolean]>([[undefined, false], ["", false], ["0", false], ["false", false], ["1", true], ["true", true]])(
    "resolves coach and scan flags for %s -> %s", (value, expected) => expect([
      readAppCapabilities({ COACH_ENABLED: value }).coach, readAppCapabilities({ FEATURE_SCAN: value }).scan,
    ]).toEqual([expected, expected]));
  it.each([
    ["production", { VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "app.example" }, "https://app.example"],
    ["production without a usable name", { VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "not a host" }, undefined],
    ["a preview, which also knows the production name", { VERCEL_ENV: "preview", VERCEL_PROJECT_PRODUCTION_URL: "app.example" }, null],
    ["a developer's server, which a phone opens over https", { NODE_ENV: "development" }, null],
    ["any other server", { NODE_ENV: "production" }, undefined],
  ])("says which address stays on %s", (_where, env, site) => { expect(readAppCapabilities(env).device?.site).toBe(site); });
  it("prefers server scan flag, deduplicates capture methods, reports device/Oura setup, and provides value", () => {
    const value: AppCapabilities = { coach: true, scan: false, captureMethods: ["photo", "label"] };
    expect([readAppCapabilities({ NEXT_PUBLIC_FEATURE_SCAN: "1" }).scan,
      readAppCapabilities({ FEATURE_SCAN: "0", NEXT_PUBLIC_FEATURE_SCAN: "1" }).scan,
      readAppCapabilities({}).captureMethods, readAppCapabilities({ CAPTURE_METHODS: "photo,unknown,label,photo" }).captureMethods,
      readAppCapabilities({ HEALTH_INGEST_ENABLED: "0", OURA_CLIENT_ID: "id" }).device,
      readAppCapabilities({ HEALTH_INGEST_ENABLED: "1", OURA_CLIENT_ID: "id" }).device,
      readAppCapabilities({ HEALTH_INGEST_ENABLED: "1", OURA_CLIENT_ID: "id",
        OURA_CLIENT_SECRET: "secret", OURA_REDIRECT_URI: "https://app.test/callback" }).device]).toEqual([
      true, false, [], ["label", "photo"], { enabled: false, ouraConfigured: false },
      { enabled: true, ouraConfigured: false }, { enabled: true, ouraConfigured: true },
    ]);
    expect(renderToStaticMarkup(<CapabilitiesProvider value={value}><CapabilityProbe /></CapabilitiesProvider>))
      .toContain(JSON.stringify(value).replaceAll('"', "&quot;"));
  });
});
describe("/scan redirect & root viewport", () => {
  it("redirects /scan temporarily and keeps pinch-zoom available in root viewport", async () => {
    const { default: ScanPage } = await import("@/app/scan/page");
    expect(() => ScanPage()).toThrow("redirected");
    expect(nav.redirect).toHaveBeenCalledWith("/coach?open=scan");
    expect(await (await import("../../next.config")).default.redirects?.())
      .toEqual([{ source: "/scan", destination: "/coach?open=scan", permanent: false }]);
    expect(readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8").split("export const viewport")[1])
      .not.toMatch(/userScalable|maximumScale/);
  });
});
