// @vitest-environment jsdom
/** Google Calendar in Settings: what a person sees in each state, and what each tap sends. The server is a fake. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CalendarRow from "@/components/settings/CalendarRow";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?state=made-up";
const OFF = { configured: false, connected: false, lost: false }, NONE = { ...OFF, configured: true };
const ON = { ...NONE, connected: true }, LOST = { ...ON, lost: true };
const fetcher = vi.fn(), assign = vi.fn();
const answers = (...bodies: (object | Response)[]) => bodies.forEach((b) => fetcher.mockResolvedValueOnce(b instanceof Response ? b : Response.json(b)));
const sent = () => fetcher.mock.calls.map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : null]);
const at = (address: string) => window.history.replaceState({ kept: 1 }, "", address);
const show = async (status: object, address = "/settings#health") => { at(address); answers(status); render(<CalendarRow />); await screen.findByText("Google Calendar"); };
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER)); fetcher.mockReset(); assign.mockReset();
  vi.stubGlobal("fetch", fetcher);
  const real = window.location;
  vi.stubGlobal("location", { assign, get href() { return real.href; }, get host() { return real.host; }, get origin() { return real.origin; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.jadasNative; at("/"); });

const down = () => Response.json({ error: "internal" }, { status: 500 });
it("shows nothing while the app cannot connect a calendar", async () => {
  answers(OFF); const { container } = render(<CalendarRow />);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1)); await new Promise((r) => setTimeout(r, 20));
  expect(container.innerHTML).toBe("");
});

it("says so when the server cannot tell, and checks again on a tap", async () => {
  answers(down(), down(), ON); render(<CalendarRow />);
  expect(await screen.findByText("Could not check whether your calendar is connected.")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(button("Try again")); await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2)); await waitFor(() => expect((button("Try again") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button("Try again")); expect(await screen.findByText(/^Connected\./)).toBeTruthy(); expect(screen.queryByText(/Could not check/)).toBeNull();
});

it("says what the coach gets before anyone connects, and opens the page of Google with the way back", async () => {
  await show(NONE);
  expect(screen.getByText(/Your coach and its AI model see when your main calendar is busy\. They never see what, where or with whom\./)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Disconnect/ })).toBeNull();
  answers({ url: GOOGLE }); fireEvent.click(button("Connect"));
  await waitFor(() => expect(assign).toHaveBeenCalledWith(GOOGLE));
  expect(sent()[1]).toEqual(["POST", "/api/calendar", { returnTo: "/settings#health" }]);
  for (const [, init] of fetcher.mock.calls) expect(init.headers.get("x-smc-account")).toBe(TEST_USER);
});

it("stays on the page and says why when the start fails, in words a person can read", async () => {
  await show(NONE);
  answers(Response.json({ error: "rate_limited", message: "Too many requests." }, { status: 429, headers: { "retry-after": "1200" } }));
  fireEvent.click(button("Connect"));
  expect((await screen.findByRole("alert")).textContent).toBe("Google Calendar had too many requests right now — try again in about 20 minutes.");
  cleanup(); await show(NONE); fetcher.mockRejectedValueOnce(new TypeError("Failed to fetch")); fireEvent.click(button("Connect"));
  expect((await screen.findByRole("alert")).textContent).toBe("Couldn't connect. Check your internet connection and try again.");
  expect(assign).not.toHaveBeenCalled();
});

it("disconnects after a second tap, and gives the focus back", async () => {
  await show(ON);
  expect(screen.getByText(/^Connected\./)).toBeTruthy(); expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
  fireEvent.click(button("Disconnect Google Calendar")); expect(fetcher).toHaveBeenCalledTimes(1);
  answers({ revoked: true }); fireEvent.click(button("Disconnect now Google Calendar"));
  await waitFor(() => button("Connect")); expect(sent()[1]).toEqual(["DELETE", "/api/calendar", null]);
  expect(screen.queryByRole("alert")).toBeNull(); expect(document.activeElement).toBe(screen.getByRole("group", { name: "Google Calendar" }));
});

it("says so when Google did not confirm that the permission is gone", async () => {
  await show(ON); fireEvent.click(button("Disconnect Google Calendar"));
  answers({ revoked: false }); fireEvent.click(button("Disconnect now Google Calendar"));
  expect((await screen.findByRole("alert")).textContent).toContain("Google did not confirm it");
  expect(screen.getByRole("link", { name: "your Google account" }).getAttribute("href")).toBe("https://myaccount.google.com/connections");
});

it("keeps saying connected when the disconnect fails", async () => {
  await show(ON); fireEvent.click(button("Disconnect Google Calendar"));
  answers(Response.json({ error: "internal" }, { status: 500 })); fireEvent.click(button("Disconnect now Google Calendar"));
  await waitFor(() => expect(screen.getAllByText("Try again").length).toBeGreaterThan(0));
  expect(screen.getByText(/^Connected\./)).toBeTruthy(); expect(screen.getByRole("alert").textContent).toMatch(/\w/);
});

it("offers both ways out when Google ended the connection", async () => {
  await show(LOST);
  expect(screen.getByText(/Google ended the connection/)).toBeTruthy(); button("Disconnect Google Calendar");
  answers({ url: GOOGLE }); fireEvent.click(button("Connect again")); await waitFor(() => expect(assign).toHaveBeenCalledWith(GOOGLE));
});

it.each([["denied", /did not get your permission\.$/], ["not_allowed", /permission for the calendar/], ["bad_state", /too old/], ["signed_out", /signed out on the way/],
  ["exchange_failed", /^Google did not finish the connection/], ["constructor", /^Google did not finish the connection/], ["<b>x</b>", /^Google did not finish the connection/]])(
  "says once what went wrong at Google: %s", async (word, line) => {
    await show(NONE, `/settings?from=a&calendar=${encodeURIComponent(word)}#health`);
    expect((await screen.findByRole("alert")).textContent).toMatch(line);
    expect([window.location.href.replace(window.location.origin, ""), window.history.state]).toEqual(["/settings?from=a#health", { kept: 1 }]);
    answers({ url: GOOGLE }); fireEvent.click(button("Connect")); await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

it("believes the server and not the address", async () => {
  await show(NONE, "/settings?calendar=connected#health");
  expect(screen.queryByText(/^Connected\./)).toBeNull(); expect(screen.queryByRole("alert")).toBeNull(); expect(window.location.href).not.toContain("calendar="); cleanup();
  await show(ON, "/settings?calendar=bad_state#health"); expect(screen.queryByRole("alert")).toBeNull(); cleanup();
  await show(LOST, "/settings?calendar=denied#health"); expect(screen.getByRole("alert")).toBeTruthy();
});

it("keeps the answer of Google when React runs its effects twice", async () => {
  at("/settings?calendar=denied#health"); answers(NONE, NONE);
  render(<StrictMode><CalendarRow /></StrictMode>);
  expect((await screen.findByRole("alert")).textContent).toMatch(/did not get your permission/);
});

it("sends a person in the iPhone app to Safari, because Google refuses to open there", async () => {
  window.jadasNative = { isNativeIOS: true }; await show(NONE);
  expect(screen.getByText(`Google does not open here. Open ${window.location.host} in Safari, sign in and connect it there.`)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull(); cleanup();
  await show(ON); button("Disconnect Google Calendar"); expect(screen.queryByText(/Safari/)).toBeNull();
});

const net = () => { const line = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true); return { turn: (on: boolean) => act(() => { line.mockReturnValue(on); window.dispatchEvent(new Event(on ? "online" : "offline")); }), line }; };
it.each([[true, "online"], [false, "offline"]])("forgets what it showed when the account leaves this phone: %s", async (on) => {
  const { turn, line } = net(); await show(ON); turn(on); act(() => { unbindAccount(); });
  await waitFor(() => expect(screen.queryByText("Google Calendar")).toBeNull());
  turn(true); await act(() => new Promise((r) => setTimeout(r, 20))); expect(screen.queryByText("Google Calendar")).toBeNull(); line.mockRestore();
});

it("waits for a connection, asks then, and offers no tap that cannot work", async () => {
  const { turn, line } = net(); line.mockReturnValue(false);
  render(<CalendarRow />); expect(fetcher).not.toHaveBeenCalled();
  answers(NONE); turn(true); await screen.findByText("Google Calendar"); expect((button("Connect") as HTMLButtonElement).disabled).toBe(false);
  turn(false); expect((button("Connect") as HTMLButtonElement).disabled).toBe(true); turn(true); cleanup();
  await show(ON); turn(false); expect((button("Disconnect Google Calendar") as HTMLButtonElement).disabled).toBe(true); line.mockRestore();
});

it("asks once more when the server did not answer on the way back from Google", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    at("/settings?calendar=denied#health");
    answers(down(), NONE); render(<CalendarRow />); await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1)); await act(() => vi.advanceTimersByTimeAsync(3000));
    expect((await screen.findByRole("alert")).textContent).toContain("Google did not get your permission"); expect(fetcher).toHaveBeenCalledTimes(2); cleanup();
    // The reason has left the address, so it stays in the row until the server can be asked.
    at("/settings?calendar=denied#health"); answers(down(), down()); render(<CalendarRow />); await act(() => vi.advanceTimersByTimeAsync(20_000)); expect(fetcher).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("alert").textContent).toContain("Google did not get your permission"); expect(screen.getByText(/^Could not check/)).toBeTruthy();
    answers(NONE); fireEvent.click(button("Try again")); await screen.findByRole("button", { name: "Connect" }); expect(screen.getByRole("alert").textContent).toContain("Google did not get your permission"); expect(fetcher).toHaveBeenCalledTimes(5); cleanup();
    at("/settings#health"); answers(down()); render(<CalendarRow />); await act(() => vi.advanceTimersByTimeAsync(20_000)); expect(fetcher).toHaveBeenCalledTimes(6);
  } finally { vi.useRealTimers(); }
});

it("looks again when they come back to the app, and an old note goes when it is connected", async () => {
  await show(NONE, "/settings?calendar=denied#health"); expect(await screen.findByRole("alert")).toBeTruthy();
  const turn = (state: string) => { vi.spyOn(document, "visibilityState", "get").mockReturnValue(state as DocumentVisibilityState); fireEvent(document, new Event("visibilitychange")); };
  turn("hidden"); expect(fetcher).toHaveBeenCalledTimes(1);
  answers(ON); turn("visible"); expect(await screen.findByText(/^Connected\./)).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
  cleanup(); fireEvent(document, new Event("visibilitychange")); expect(fetcher).toHaveBeenCalledTimes(2); vi.restoreAllMocks();
});

it("stays disconnected when an older answer comes late", async () => {
  await show(ON); let late = (_: Response) => {}; fetcher.mockReturnValueOnce(new Promise<Response>((resolve) => { late = resolve; }));
  fireEvent(document, new Event("visibilitychange")); expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.click(button("Disconnect Google Calendar")); answers({ revoked: false }); fireEvent.click(button("Disconnect now Google Calendar")); await waitFor(() => button("Connect"));
  await act(async () => { late(Response.json(ON)); await new Promise((r) => setTimeout(r, 20)); }); button("Connect"); expect(screen.getByRole("alert").textContent).toContain("Google did not confirm it");
  answers(ON); fireEvent(document, new Event("visibilitychange")); expect(await screen.findByText(/^Connected\./)).toBeTruthy();
});
