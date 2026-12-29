// @vitest-environment jsdom
/** Double-tap guard on HealthSourcesSheet before React paints the disabled button state. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const health = vi.hoisted(() => ({ revoke: vi.fn(), connect: vi.fn() }));
vi.mock("@/lib/health-client", () => ({
  connectOura: health.connect, disconnectOura: vi.fn(), issueToken: vi.fn(), revokeToken: health.revoke,
}));
const { default: HealthSourcesSheet } = await import("@/components/HealthSourcesSheet");
// The sheet offers Connect Oura only when the server says it has an Oura client.
const WITH_OURA = { coach: false, scan: false, captureMethods: [], device: { enabled: true, ouraConfigured: true } };
const renderSheet = (extra: Partial<Parameters<typeof HealthSourcesSheet>[0]> = {}) => render(
  <CapabilitiesProvider value={WITH_OURA}>
    <MotionConfig reducedMotion="always">
      <HealthSourcesSheet onClose={() => {}} onChanged={() => {}} sources={[]} {...extra} />
    </MotionConfig>
  </CapabilitiesProvider>,
);
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => { cleanup(); unbindAccount(); });
describe("the health connections sheet", () => {
  it("sends one revoke and one Oura sign-in for double taps", async () => {
    let done!: () => void;
    health.revoke.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    const onChanged = vi.fn();
    const sources = [{ id: "s1", kind: "apple_health_shortcut", device_label: "Apple Health Shortcut", revoked: false }];
    renderSheet({ appleOnly: true, onChanged, sources: sources as never });
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Revoke Apple Health Shortcut" })); });
    const revoke = screen.getByRole("button", { name: "Tap again to revoke Apple Health Shortcut" });
    act(() => { fireEvent.click(revoke); fireEvent.click(revoke); });
    await act(async () => { done(); });
    expect([health.revoke, onChanged].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    cleanup(); health.connect.mockImplementation(() => new Promise(() => {})); renderSheet();
    const connect = screen.getByRole("button", { name: "Connect Oura" });
    act(() => { fireEvent.click(connect); fireEvent.click(connect); });
    expect(health.connect).toHaveBeenCalledOnce();
  });
});
