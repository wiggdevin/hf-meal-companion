// @vitest-environment jsdom
/** The calendar that keeps itself up to date, in Settings: what a person sees in each state, and what each tap sends. The server is a fake. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CalendarFeed from "@/components/settings/CalendarFeed";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const OFF = { available: true, on: false, names: false }, ON = { ...OFF, on: true }, path = (c: string) => `/api/calendar/feed/${c.repeat(43)}.ics`;
const fetcher = vi.fn(), write = vi.fn();
const answers = (...bodies: (object | Response)[]) => bodies.forEach((b) => fetcher.mockResolvedValueOnce(b instanceof Response ? b : Response.json(b)));
const sent = () => fetcher.mock.calls.map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : null]);
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name })), names = () => screen.getByRole("switch", { name: "Show names of meals and workouts" });
const show = async (status: object, words: RegExp) => { answers(status); render(<CalendarFeed />); return screen.findByText(words); };
const phone = (agent: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
const turnOn = async () => { await show(OFF, /^Turn it on to get a private address/); answers({ ...ON, path: path("a") }); tap("Turn on"); return screen.findByText(`${window.location.origin}${path("a")}`); };

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER)); fetcher.mockReset(); write.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetcher); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete window.jadasNative; });

it("says that it is not available yet, and offers nothing to tap", async () => {
  await show({ available: false, on: false, names: false }, /^Not available yet\.$/); expect(screen.queryAllByRole("button")).toEqual([]); expect(screen.queryByRole("switch")).toBeNull();
});
it("makes the address on a tap, says that it is shown only now, and copies it", async () => {
  phone("Mozilla/5.0 (Linux; Android 16)"); await turnOn(); expect(sent()[1]).toEqual(["POST", "/api/calendar/feed", null]);
  const words = screen.getByText(/we cannot show it again/); expect(document.activeElement).toBe(words);
  expect(screen.queryByRole("link")).toBeNull(); expect(screen.getByText(/In Google Calendar on a computer, choose Other calendars, From URL, and paste it\./)).toBeTruthy();
  tap("Copy address"); await waitFor(() => expect(write).toHaveBeenCalledWith(`${window.location.origin}${path("a")}`));
  cleanup(); await show(ON, /^On\. .*Make a new one if you need it\.$/); expect(document.body.textContent).not.toContain("/api/calendar/feed/");
});
it("opens the question of the iPhone with a webcal link, and in the iPhone app it says where to paste the address", async () => {
  phone("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)"); await turnOn();
  expect(screen.getByRole("link", { name: "Open in Calendar" }).getAttribute("href")).toBe(`webcal://${window.location.host}${path("a")}`);
  cleanup(); fetcher.mockReset(); window.jadasNative = { isNativeIOS: true } as never; await turnOn();
  expect(screen.queryByRole("link")).toBeNull(); expect(screen.getByText(/Add Subscription Calendar, and paste it\./)).toBeTruthy();
});
it("shows names only after a tap, and says before it who can read them", async () => {
  await show(ON, /^On\./); expect(names().getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText(/It says only Meal 2 or Workout\. Anyone who has the address can read it, and so can the company behind your calendar\./)).toBeTruthy();
  answers({ ...ON, names: true }); fireEvent.click(names()); await waitFor(() => expect(names().getAttribute("aria-checked")).toBe("true"));
  expect(sent()[1]).toEqual(["PATCH", "/api/calendar/feed", { names: true }]);
});
it("replaces the address, and turns it off, after a second tap", async () => {
  await turnOn(); tap("New address"); expect(fetcher).toHaveBeenCalledTimes(2);
  answers({ ...ON, path: path("b") }); tap("New address now"); await screen.findByText(`${window.location.origin}${path("b")}`); expect(document.body.textContent).not.toContain(path("a"));
  tap("Turn off this calendar"); answers(OFF); tap("Turn off now this calendar");
  const words = await screen.findByText("Off. The address no longer works. Delete this calendar in your calendar app too.");
  expect(sent()[3]).toEqual(["DELETE", "/api/calendar/feed", null]); expect(document.activeElement).toBe(words); expect(document.body.textContent).not.toContain(path("b"));
});
it("keeps what is true when a change fails, and says so", async () => {
  await show(ON, /^On\./); tap("Turn off this calendar"); answers(Response.json({ error: "internal", message: "Something went wrong." }, { status: 500 })); tap("Turn off now this calendar");
  expect((await screen.findByRole("alert")).textContent).toBeTruthy(); expect(screen.getByText(/^On\./)).toBeTruthy();
});
it("says when it cannot check, and checks again on a tap", async () => {
  answers(Response.json({ error: "internal" }, { status: 500 }), ON); render(<CalendarFeed />);
  expect((await screen.findByRole("alert")).textContent).toBe("Could not check whether this is on."); tap("Try again"); await screen.findByText(/^On\./); expect(screen.queryByRole("alert")).toBeNull();
});
it("takes the address off the screen when the account changes", async () => {
  await turnOn(); act(() => unbindAccount()); expect(document.body.textContent).not.toContain(path("a"));
});
