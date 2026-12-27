// @vitest-environment jsdom
/** The membership card in settings: what each state says, and when the card is not there at all. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MembershipCard from "@/components/settings/MembershipCard";
import type { Membership } from "@/lib/billing/contracts";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const FREE: Membership = { tier: "free", status: "free", effectiveUntil: null, cancelAtPeriodEnd: false, features: [], revision: 0 };
const PAID: Membership = { tier: "individual", status: "active", effectiveUntil: "2040-03-15T12:00:00.000Z", cancelAtPeriodEnd: false,
  features: ["advanced_reports"], revision: 3 };
const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn();
const json = (body: unknown, status = 200) => Response.json(body, { status });
const serve = (membership: () => Response | Promise<Response>, portal: () => Response = () => json({ url: "https://pay.test/page" })) =>
  fetchMock.mockImplementation(async (input) => (String(input) === "/api/billing/portal" ? portal() : membership()));
const calls = (path: string) => fetchMock.mock.calls.filter(([input]) => String(input) === path);
const manage = () => screen.findByRole("button", { name: "Manage billing" }) as Promise<HTMLButtonElement>;

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER));
  fetchMock.mockReset(); assign.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { assign });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the membership card", () => {
  it.each<[string, () => Response | Promise<Response>]>([
    ["membership is switched off", () => json({ error: "not_available" }, 404)], ["the session ended", () => json({ error: "sign_in" }, 401)],
    ["the phone is offline", () => Promise.reject(new TypeError("offline"))],
  ])("shows nothing when %s", async (_, answer) => {
    serve(answer);
    const { container } = render(<MembershipCard />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(container.innerHTML).toBe("");
  });

  it.each<[string, Membership, string, { plans: boolean; billing: boolean }]>([
    ["free plan", FREE, "You have no paid membership.", { plans: true, billing: false }],
    ["open checkout", { ...FREE, status: "pending" }, "not finished, or your payment is still being confirmed", { plans: true, billing: false }],
    ["open checkout after an ended membership", { ...FREE, status: "pending", revision: 4 }, "Your checkout is not finished", { plans: true, billing: true }],
    ["subscription waiting for its first payment", { ...PAID, status: "pending", effectiveUntil: null }, "still being confirmed", { plans: false, billing: true }],
    ["paid", PAID, "Active until 15 March 2040. It renews by itself.", { plans: false, billing: true }],
    ["cancelled", { ...PAID, cancelAtPeriodEnd: true }, "Cancelled. You keep it until 15 March 2040, and it does not renew.", { plans: false, billing: true }],
    ["failed payment", { ...PAID, status: "grace" }, "Update your card by 15 March 2040 to keep your membership.", { plans: false, billing: true }],
    ["failed payment after a cancellation", { ...PAID, status: "grace", cancelAtPeriodEnd: true }, "It ends by 15 March 2040.", { plans: false, billing: true }],
    ["paused", { ...PAID, status: "suspended", effectiveUntil: null }, "Your membership is paused and gives no access now.", { plans: false, billing: true }],
    ["ended", { ...PAID, status: "expired" }, "Your membership ended on 15 March 2040.", { plans: true, billing: true }],
  ])("%s: says so and offers the right next step", async (_, membership, text, { plans, billing }) => {
    serve(() => json(membership));
    const { container } = render(<MembershipCard />);
    await screen.findByRole("heading", { name: "Membership" });
    expect(container.textContent).toContain(text);
    expect(screen.queryByRole("link", { name: "See plans" })?.getAttribute("href") ?? null).toBe(plans ? "/pricing" : null);
    expect(screen.queryByRole("button", { name: "Manage billing" }) !== null).toBe(billing);
  });

  it("could not load: says so and tries again", async () => {
    serve(() => json({ error: "internal" }, 500));
    render(<MembershipCard />);
    const again = await screen.findByRole("button", { name: "Try again" });
    serve(() => Promise.reject(new TypeError("offline")));
    fireEvent.click(again);
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(screen.getByRole("button", { name: "Try again" })).toBe(again);
    serve(() => json(PAID));
    fireEvent.click(again);
    await manage();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Individual membership" })));
  });

  it("leaves the focus alone when nobody pressed Try again", async () => {
    serve(() => json(PAID));
    render(<MembershipCard />);
    await manage();
    expect(document.activeElement).toBe(document.body);
  });

  it("gives up on a billing page that never answers and frees the button", async () => {
    serve(() => json(PAID));
    render(<MembershipCard />);
    const button = await manage();
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(17_000); });
      expect(button.disabled).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
      expect([button.disabled, screen.getByRole("alert").textContent, assign.mock.calls]).toEqual([false, expect.stringContaining("Could not open billing"), []]);
    } finally { vi.useRealTimers(); }
  });

  it("opens the billing page once, sends no customer, and is usable again after the way back", async () => {
    serve(() => json(PAID));
    render(<MembershipCard />);
    const button = await manage();
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(assign.mock.calls).toEqual([["https://pay.test/page"]]));
    const [[, init], ...more] = calls("/api/billing/portal");
    expect([init?.method, init?.body, more]).toEqual(["POST", undefined, []]);
    expect(button.disabled).toBe(true);

    serve(() => json({ ...PAID, cancelAtPeriodEnd: true }));
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    await screen.findByText(/^Cancelled\./);
    expect((await manage()).disabled).toBe(false);
  });

  it("says when the billing page cannot be opened and stays on the page", async () => {
    serve(() => json(PAID), () => json({ error: "provider_unavailable" }, 502));
    render(<MembershipCard />);
    fireEvent.click(await manage());
    expect((await screen.findByRole("alert")).textContent).toContain("Could not open billing. Try again.");
    expect([assign.mock.calls, (await manage()).disabled]).toEqual([[], false]);
  });

  it("disappears when the account goes", async () => {
    serve(() => json(PAID));
    const { container } = render(<MembershipCard />);
    await manage();
    act(() => { unbindAccount(); });
    expect(container.innerHTML).toBe("");
  });
});
