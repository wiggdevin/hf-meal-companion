// @vitest-environment jsdom
/** "Connect Oura" is offered only when the server has an Oura client; a source already connected keeps Disconnect. */
import { cleanup, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import type { AppCapabilities } from "@/lib/capabilities";

vi.mock("@/lib/health-client", () => ({
  connectOura: vi.fn(), disconnectOura: vi.fn(), issueToken: vi.fn(), revokeToken: vi.fn(),
}));
const { default: HealthSourcesSheet } = await import("@/components/HealthSourcesSheet");

const OURA = { id: "s1", kind: "oura", device_label: "Oura Ring", last_received_at: null, revoked: false };
const sheet = (device: AppCapabilities["device"], sources: unknown[] = []) => render(
  <CapabilitiesProvider value={{ coach: false, scan: false, captureMethods: [], device }}>
    <MotionConfig reducedMotion="always">
      <HealthSourcesSheet onClose={() => {}} onChanged={() => {}} sources={sources as never} />
    </MotionConfig>
  </CapabilitiesProvider>,
);
const button = (name: string) => screen.queryByRole("button", { name });
afterEach(cleanup);

describe("the Oura button on the health sheet", () => {
  it.each([["no Oura client id", { enabled: true, ouraConfigured: false }], ["no device capability", undefined]] as const)(
    "is not offered with %s, nor named in the subtitle", (_label, device) => {
      sheet(device);
      expect(button("Connect Oura")).toBeNull();
      expect(screen.queryByText("Connect Apple Health or Oura.")).toBeNull();
      expect(screen.getByText("Connect Apple Health.")).toBeTruthy();
    });
  it("is offered when the server can start Oura", () => {
    sheet({ enabled: true, ouraConfigured: true });
    expect(button("Connect Oura")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /blood oxygen/i }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: /workout summaries/i }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Connect Apple Health or Oura.")).toBeTruthy();
  });
  it("can sync on demand when configured and connected", () => {
    sheet({ enabled: true, ouraConfigured: true }, [OURA]);
    expect(button("Sync Oura now")).toBeTruthy();
  });
  it("keeps Disconnect for a connected source when the client id is gone", () => {
    sheet({ enabled: true, ouraConfigured: false }, [OURA]);
    expect(button("Disconnect Oura")).toBeTruthy();
  });
});
