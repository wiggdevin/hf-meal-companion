// @vitest-environment jsdom
/** The household card in settings: what each side sees, what it sends, and when it is not there at all. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Household from "@/components/billing/Household";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { HouseholdView } from "@/lib/server/household/entitlements";
import { TEST_USER } from "@/tests/helpers/account";

const NONE: HouseholdView = { role: "none", offer: true, price: "$1.00 per month", otherPlan: false };
const MEMBER = "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22", OPEN = "8f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f33";
const PAYER: HouseholdView = { role: "payer", active: true, offer: false, price: null, seats: { used: 3, total: 6 },
  members: [{ id: MEMBER, name: "a…a@example.test", joinedAt: "2040-03-15T12:00:00.000Z" }], invitations: [{ id: OPEN, expiresAt: "2040-03-20T12:00:00.000Z" }] };
const fetchMock = vi.fn<typeof fetch>(), assign = vi.fn();
const json = (body: unknown, status = 200) => Response.json(body, { status });
let view: () => Response | Promise<Response>, change: () => Response | Promise<Response>;
const sent = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>);
const press = async (name: string | RegExp) => { fireEvent.click(await screen.findByRole("button", { name })); };
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER));
  fetchMock.mockReset().mockImplementation(async (_input, init) => (init?.method === "POST" ? change() : view()));
  assign.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { assign });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the household card", () => {
  it.each<[string, () => Response | Promise<Response>]>([
    ["households are switched off", () => json({ error: "not_available" }, 404)], ["the session ended", () => json({ error: "unauthorized" }, 401)],
    ["the phone is offline", () => Promise.reject(new TypeError("offline"))],
  ])("shows nothing when %s", async (_, answer) => {
    view = answer;
    const { container } = render(<Household />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await settle();
    expect(container.innerHTML).toBe("");
  });

  it("could not load: says so and tries again", async () => {
    view = () => json({ error: "internal" }, 500);
    render(<Household />);
    view = () => json(NONE);
    await press("Try again");
    const heading = await screen.findByRole("heading", { name: "Household plan" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("sells the plan at the server's price, and keeps one key until the server refuses it", async () => {
    view = () => json(NONE); change = () => Promise.reject(new TypeError("offline"));
    const { container } = render(<Household />);
    await screen.findByText("$1.00 per month. It renews until you cancel.");
    await press("Buy the household plan");
    expect((await screen.findByRole("alert")).textContent).toContain("Check your connection");
    change = () => json({ error: "invalid_request", message: "Start again." }, 400);
    await press("Buy the household plan");
    await waitFor(() => expect(container.textContent).toContain("Start again."));
    change = () => json({ url: "https://pay.test/page" });
    await press("Buy the household plan");
    await waitFor(() => expect(assign.mock.calls).toEqual([["https://pay.test/page"]]));
    const [first, second, third] = sent();
    expect(first).toEqual({ action: "buy", requestKey: expect.any(String) });
    expect([second.requestKey === first.requestKey, third.requestKey === second.requestKey]).toEqual([true, false]);
  });

  it.each<[string, HouseholdView, string]>([
    ["no price could be read", { ...NONE, price: null }, "The payment page shows the price"],
    ["another membership runs", { ...NONE, offer: false, otherPlan: true }, "once your current membership has ended"],
    ["a seat that works", { role: "member", active: true, ownPlan: false }, "nothing you do"],
    ["a seat, and an own plan at the same time", { role: "member", active: true, ownPlan: true }, "leave this household first"],
    ["a seat in a plan that ended", { role: "member", active: false, ownPlan: false }, "its seats give no access now"],
    ["a payer whose plan ended", { ...PAYER, active: false, offer: true } as HouseholdView, "Buy the household plan"],
  ])("%s: says so", async (_, shown, text) => {
    view = () => json(shown);
    const { container } = render(<Household />);
    await waitFor(() => expect(container.textContent).toContain(text));
    expect(screen.queryByRole("button", { name: "Buy the household plan" }) !== null).toBe(shown.role !== "member" && shown.offer);
    expect(screen.queryByRole("button", { name: "Make an invitation" })).toBeNull();
    // Only an active seat opens the report here. A payer finds the link on the membership card.
    expect(screen.queryByRole("link", { name: "Open your four-week report" })?.getAttribute("href") ?? null)
      .toBe(shown.role === "member" && shown.active ? "/reports/advanced" : null);
  });

  it("joins with a code, and leaves only after a question", async () => {
    view = () => json(NONE); change = () => json({ error: "invite_unusable", message: "This invitation cannot be used with this account." }, 404);
    render(<Household />);
    fireEvent.change(await screen.findByLabelText("Invitation code"), { target: { value: "code-1" } });
    await press("Join a household");
    expect((await screen.findByRole("alert")).textContent).toContain("cannot be used with this account");
    change = () => json({ household: { role: "member", active: true, ownPlan: false } });
    await press("Join a household");
    const heading = await screen.findByRole("heading", { name: "You have a seat in a household" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await press("Leave the household");
    expect(sent()).toHaveLength(2);
    change = () => json({ household: NONE });
    await press("Leave");
    await screen.findByRole("heading", { name: "Household plan" });
    expect(sent()).toEqual([{ action: "accept", code: "code-1" }, { action: "accept", code: "code-1" }, { action: "leave" }]);
  });

  it("the payer sees the seats, gets a code once, and removes only after a question", async () => {
    view = () => json(PAYER); change = () => json({ household: PAYER, code: "secret-code" });
    render(<Household />);
    await screen.findByText("3 of 6 seats used, yours and open invitations included.");
    fireEvent.change(screen.getByLabelText("Their email address"), { target: { value: "guest@example.test" } });
    await press("Make an invitation");
    expect((await screen.findByLabelText("Invitation code") as HTMLInputElement).value).toBe("secret-code");
    await press(/^Remove: a…a@example\.test/);
    expect(sent()).toHaveLength(1);
    change = () => json({ household: { ...PAYER, members: [] } });
    await press("Remove");
    await waitFor(() => expect(screen.queryByText("a…a@example.test")).toBeNull());
    expect(screen.queryByLabelText("Invitation code")).toBeNull();
    await press(/^Withdraw: /);
    await press("Withdraw");
    await waitFor(() => expect(sent()).toEqual([{ action: "invite", email: "guest@example.test" }, { action: "remove", memberId: MEMBER },
      { action: "withdraw", invitationId: OPEN }]));
  });

  it("disappears when the account goes", async () => {
    view = () => json(PAYER);
    const { container } = render(<Household />);
    await screen.findByRole("heading", { name: "Your household plan" });
    act(() => { unbindAccount(); });
    expect(container.innerHTML).toBe("");
  });
});
