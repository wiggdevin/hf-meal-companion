// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example/" }
/** HealthSourcesSheet audit checks, Oura returnTo / error messages, and Apple Health setup recipes. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { safeReturnTo } from "@/lib/health/oura-return";
import { oauthReturnTo } from "@/lib/server/oura-return";
import { TEST_USER } from "@/tests/helpers/account";
import { btnDisabled, clickBtn, goneRole, goneText, seesAll, setOnline, setupDomTest, teardownDomTest } from "./_body_harness";

const health = vi.hoisted(() => ({ revoke: vi.fn(), connect: vi.fn(), issue: vi.fn(), disconnect: vi.fn() }));
vi.mock("@/lib/health-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/health-client")>()),
  connectOura: health.connect, disconnectOura: health.disconnect, issueToken: health.issue, revokeToken: health.revoke,
}));

const { default: HealthSourcesSheet, HealthSourceRecipes } = await import("@/components/HealthSourcesSheet");
const { HealthRequestError } = await import("@/lib/health-client");

const SHORTCUT = { id: "s1", kind: "apple_health_shortcut", device_label: "Apple Health Shortcut", last_received_at: null, revoked: false };
const OURA = { id: "o1", kind: "oura", device_label: null, last_received_at: null, revoked: false };
// The sheet offers Connect Oura only when the server says it has an Oura client.
const WITH_OURA = { coach: false, scan: false, captureMethods: [], device: { enabled: true, ouraConfigured: true } };
const sheet = (sources: unknown[] = [], appleOnly = false, site?: string | null) => render(
  <CapabilitiesProvider value={{ ...WITH_OURA, device: { ...WITH_OURA.device, site } }}>
    <MotionConfig reducedMotion="always">
      <HealthSourcesSheet appleOnly={appleOnly} onClose={() => {}} onChanged={() => {}} sources={sources as never} />
    </MotionConfig>
  </CapabilitiesProvider>,
);
const connectAt = async (address?: string) => {
  if (address) window.history.replaceState(null, "", address);
  sheet();
  await act(async () => { clickBtn("Connect Oura"); });
};

beforeEach(() => {
  setupDomTest(TEST_USER);
  window.history.replaceState(null, "", "/body");
  for (const fn of Object.values(health)) fn.mockReset();
});
afterEach(teardownDomTest);

describe("the health connections sheet (UI audit 2026-10-18)", () => {
  it("shows the code inside the tapped section and stops a second code", async () => {
    health.issue.mockResolvedValue({ token: "tok-123", source: { id: "n1" } });
    sheet([], true);
    const [shortcut] = screen.getAllByRole("button", { name: "Create connection code" });
    await act(async () => { fireEvent.click(shortcut); });
    const code = screen.getByText("tok-123");
    expect(shortcut.closest("section")?.contains(code)).toBe(true);
    expect(screen.getByText(/shown once/).getAttribute("role")).toBe("status");
    expect(btnDisabled(screen.getByRole("button", { name: "Code created, copy it below" }))).toBe(true);
    expect(document.activeElement?.contains(code)).toBe(true);
  });

  it("revokes only on a second tap, and disarms after a pause", () => {
    vi.useFakeTimers();
    health.revoke.mockResolvedValue(undefined);
    sheet([SHORTCUT], true);
    act(() => { clickBtn("Revoke Apple Health Shortcut"); });
    expect(health.revoke).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(4100); });
    expect(screen.getByRole("button", { name: "Revoke Apple Health Shortcut" })).toBeTruthy();
    expect(health.revoke).not.toHaveBeenCalled();
  });

  it("disconnects Oura only on a second tap", () => {
    health.disconnect.mockResolvedValue(undefined);
    sheet([OURA]);
    act(() => { clickBtn("Disconnect Oura"); });
    expect(health.disconnect).not.toHaveBeenCalled();
    act(() => { clickBtn("Tap again to disconnect"); });
    expect(health.disconnect).toHaveBeenCalledOnce();
  });

  it("JE-020: says that removing a connection keeps its history, only where one can be removed", () => {
    const words = /What it already sent stays in your history/;
    for (const [sources, appleOnly, shown] of [
      [[SHORTCUT], true, true], [[OURA], false, true], [[{ ...SHORTCUT, revoked: true }], false, false], [[OURA], true, false],
    ] as const) {
      sheet([...sources], appleOnly);
      expect(screen.queryByText(words) !== null).toBe(shown);
      cleanup();
    }
  });

  it("says when Connect Oura fails", async () => {
    health.connect.mockRejectedValue(new Error("down"));
    await connectAt();
    expect(screen.getByRole("alert").textContent).toContain("did not go through");
  });

  it("turns its buttons back on when the connection returns", () => {
    setOnline(false);
    sheet([SHORTCUT], true);
    seesAll(["These need a connection."]);
    setOnline(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    goneText(["These need a connection."]);
    expect(btnDisabled(screen.getByRole("button", { name: "Revoke Apple Health Shortcut" }))).toBe(false);
  });

  it("says when each source last sent", () => {
    sheet([SHORTCUT, { ...SHORTCUT, id: "s2", last_received_at: new Date().toISOString() }], true);
    seesAll([/last received never/, /last received (0 min ago|just now)/]);
  });
});

describe("HealthSourcesSheet Oura start", () => {
  it("sends the oxygen request only after a check", async () => {
    health.connect.mockResolvedValue(undefined);
    sheet();
    fireEvent.click(screen.getByRole("checkbox", { name: /blood oxygen/i }));
    await act(async () => { clickBtn("Connect Oura"); });
    expect(health.connect.mock.calls[0][1]).toEqual({ returnTo: "/body", spo2: true });
  });
  it.each(["/body", "/train?tab=sleep#sleep", "/body?tab=sleep#sleep", "/train?d=2026-12-10", "/body#sleep"])(
    "passes the address it was opened from: %s", async (address) => {
      health.connect.mockResolvedValue(undefined);
      await connectAt(address);
      expect(health.connect.mock.calls[0][1]).toEqual({ returnTo: address });
      if (address !== "/body") expect(safeReturnTo(address, window.location.origin)).toBe(address);
    });

  it("falls back to the bare page when the address is too long, and preserves valid accented URLs", async () => {
    health.connect.mockResolvedValue(undefined);
    await connectAt(`/train?note=${"a".repeat(600)}#sleep`);
    expect(health.connect.mock.calls[0][1]).toEqual({ returnTo: "/train" });
    cleanup();
    await connectAt(`/train?note=${"a".repeat(380)}&q=${"é".repeat(18)}#sleep`);
    const { returnTo } = health.connect.mock.calls[1][1];
    expect(returnTo).toContain("#sleep");
    expect(oauthReturnTo(`nonce.${Buffer.from(returnTo).toString("base64url")}`, window.location.origin)).toBe(returnTo);
  });

  it("comes back to the row of Settings that shows Oura", async () => {
    health.connect.mockResolvedValue(undefined);
    await connectAt("/settings");
    expect(health.connect.mock.calls[0][1]).toEqual({ returnTo: "/settings#health" });
    expect(oauthReturnTo(`nonce.${Buffer.from("/settings#health").toString("base64url")}`, window.location.origin)).toBe("/settings#health");
  });

  it("leaves returnTo to the server default anywhere but /body", async () => {
    health.connect.mockResolvedValue(undefined);
    await connectAt("/onboarding");
    expect(health.connect.mock.calls[0][1]).toEqual({ returnTo: undefined });
  });

  it("shows the server's message, and keeps offline copy for a real network failure", async () => {
    health.connect.mockRejectedValueOnce(new HealthRequestError(503, "unavailable", "Health ingest is off."));
    await connectAt();
    seesAll(["Health ingest is off."]);
    goneText([/when you have a connection/]);
    cleanup();
    health.connect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await connectAt();
    seesAll([/when you have a connection/]);
  });
});

describe("Apple Health setup recipes", () => {
  const ADDRESS = "https://app.example/api/health/ingest", NO_ADDRESS = /test copy of the app/;
  const tap = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
  const button = (name: string) => screen.getByRole("button", { name });

  it("shows the full address in both sets of steps, and copies it and the code", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { clipboard: { writeText } }));
    health.issue.mockResolvedValue({ token: "tok-123", source: { id: "n1" } });
    sheet([], true);
    expect(screen.getAllByText(ADDRESS).map((el) => el.closest("li")?.textContent?.replace(/\s+/g, " "))).toEqual([
      expect.stringMatching(/then Get Contents of URL: .* Content-Type application\/json\. Add Show Result/), expect.stringContaining("REST API")]);
    for (const el of screen.getAllByText(ADDRESS)) expect(el.className).toContain("break-all");
    goneText([NO_ADDRESS]);

    await tap(button("Copy address"));
    expect(writeText).toHaveBeenLastCalledWith(ADDRESS);
    expect(button("Copy address").dataset.status).toBe("success");
    expect(screen.getByText("Copied", { selector: "[role=status]" })).toBeTruthy();

    await tap(screen.getAllByRole("button", { name: "Create connection code" })[1]);
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(button("Copy address").dataset.status).toBeUndefined();
    await tap(button("Copy connection code"));
    expect(writeText).toHaveBeenLastCalledWith("tok-123");

    writeText.mockRejectedValue(new Error("denied"));
    await tap(button("Copy address"));
    expect(screen.getByRole("alert").textContent).toContain("select and copy manually");
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("gives no address to keep on a preview, and says why", () => {
    sheet([], true, null);
    goneText([ADDRESS]);
    goneRole("button", "Copy address");
    expect(screen.getAllByText(NO_ADDRESS)).toHaveLength(2);
    expect(document.body.textContent).not.toContain(window.location.host);
  });

  it("orders Shortcut before paid exporter, shows Add Shortcut only with URL, and enforces 44px targets", () => {
    const { container } = render(<HealthSourceRecipes shortcutUrl={null} busy={false} online onIssue={() => {}} />);
    const text = container.textContent ?? "";
    const free = "Free (Shortcut) · needs your phone unlocked at the sync time";
    const paid = "Most reliable (Health Auto Export, paid app)";
    expect(text.indexOf(free)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(free)).toBeLessThan(text.indexOf(paid));
    expect(text).toContain("Premium is $1.99/month, $6.99/year, or $24.99 lifetime.");
    expect(text).toContain("The ready-made Shortcut is not published yet");
    expect(text).toContain('"source_kind": "apple_health_shortcut"');
    for (const control of screen.getAllByRole("button")) {
      expect(control.className).toMatch(/(?:\bbtn-(?:md|lg)\b|h-11|min-h-1[12])/);
    }
    cleanup();
    const url = "https://www.icloud.com/shortcuts/example";
    render(<HealthSourceRecipes shortcutUrl={url} busy={false} online onIssue={() => {}} />);
    expect(screen.getByRole("link", { name: "Add Shortcut" }).getAttribute("href")).toBe(url);
  });
});
