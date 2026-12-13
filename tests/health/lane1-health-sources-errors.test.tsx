// @vitest-environment jsdom
/**
 * The sheet starts Oura with the page it was opened from, and says what the server said instead of
 * masking every failure as "offline".
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { oauthReturnTo, safeReturnTo } from "@/lib/health/oura-return";

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("@/lib/health-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/health-client")>()),
  connectOura: mocks.connect, disconnectOura: vi.fn(), issueToken: vi.fn(), revokeToken: vi.fn(),
}));

const { default: HealthSourcesSheet } = await import("@/components/HealthSourcesSheet");
const { HealthRequestError } = await import("@/lib/health-client");

function mount() {
  render(<MotionConfig reducedMotion="always"><HealthSourcesSheet onClose={() => {}}
    onChanged={() => {}} sources={[]} /></MotionConfig>);
}
const tapConnect = async () => {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Connect Oura" })); });
};

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); mocks.connect.mockReset(); window.history.replaceState(null, "", "/body"); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("HealthSourcesSheet Oura start", () => {
  it("passes the /body path as returnTo", async () => {
    mocks.connect.mockResolvedValue(undefined);
    mount();
    await tapConnect();
    expect(mocks.connect.mock.calls[0][1]).toEqual({ returnTo: "/body" });
  });

  it.each(["/train?tab=sleep#sleep", "/body?tab=sleep#sleep", "/train?d=2026-12-10", "/body#sleep"])(
    "passes the whole address it was opened from: %s", async (address) => {
      window.history.replaceState(null, "", address);
      mocks.connect.mockResolvedValue(undefined);
      mount();
      await tapConnect();
      expect(mocks.connect.mock.calls[0][1]).toEqual({ returnTo: address });
      expect(safeReturnTo(address, window.location.origin)).toBe(address);
    });

  it("falls back to the bare page when the address is too long to be returned to", async () => {
    window.history.replaceState(null, "", `/train?note=${"a".repeat(600)}#sleep`);
    mocks.connect.mockResolvedValue(undefined);
    mount();
    await tapConnect();
    expect(mocks.connect.mock.calls[0][1]).toEqual({ returnTo: "/train" });
  });

  it("sends an address the callback can always read back from the state, accents included", async () => {
    window.history.replaceState(null, "", `/train?note=${"a".repeat(380)}&q=${"é".repeat(18)}#sleep`);
    mocks.connect.mockResolvedValue(undefined);
    mount();
    await tapConnect();
    const { returnTo } = mocks.connect.mock.calls[0][1];
    expect(returnTo).toContain("#sleep");
    const state = `nonce.${Buffer.from(returnTo).toString("base64url")}`;
    expect(oauthReturnTo(state, window.location.origin)).toBe(returnTo);
  });

  it("leaves returnTo to the server default anywhere but /body (Settings, onboarding)", async () => {
    window.history.replaceState(null, "", "/onboarding");
    mocks.connect.mockResolvedValue(undefined);
    mount();
    await tapConnect();
    expect(mocks.connect.mock.calls[0][1]).toEqual({ returnTo: undefined });
  });

  it("shows the server's specific message", async () => {
    mocks.connect.mockRejectedValue(new HealthRequestError(503, "unavailable", "Health ingest is off."));
    mount();
    await tapConnect();
    expect(screen.getByText("Health ingest is off.")).toBeTruthy();
    expect(screen.queryByText(/when you have a connection/)).toBeNull();
  });

  it("keeps the offline copy for a real network failure", async () => {
    mocks.connect.mockRejectedValue(new TypeError("Failed to fetch"));
    mount();
    await tapConnect();
    expect(screen.getByText(/when you have a connection/)).toBeTruthy();
  });
});
