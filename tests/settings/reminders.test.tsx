// @vitest-environment jsdom
/** Settings › Reminders: the list, the switches of this phone, and the row that leads there. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RemindersRow from "@/components/settings/RemindersRow";
import RemindersView from "@/components/settings/RemindersView";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { PhoneAnswer, Reminder } from "@/lib/reminders/types";
import { giveAddress, installPhone, KEY, phone, removePhone } from "@/tests/helpers/fake-phone";

const ID = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`, ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const reminder = (n: number, text: string, over: Partial<Reminder> = {}): Reminder => ({ id: ID(n), text, time: "08:00", date: null, days: [1, 2, 3, 4, 5], zone: ZONE, nextAt: "2199-01-01T07:00:00.000Z", lastAt: null, lastResult: null, ...over });
const DONE = { days: null, date: "2020-01-02", nextAt: null, lastAt: "2020-01-02T07:00:00.000Z" } as const;
let list: Reminder[], key: string | null, here: PhoneAnswer, calls: [string, unknown][], refuse: Record<string, Response>;
beforeEach(() => {
  installPhone(); [list, key, here, calls, refuse] = [[], KEY, { here: false, words: false, others: 0 }, [], {}]; bindAccount("account-a"); window.location.hash = "";
  vi.stubGlobal("fetch", vi.fn(async (url: string, { method = "GET", body }: RequestInit = {}) => {
    const what = `${method} ${url.replace("/api/reminders", "")}`.trim(), said = body ? JSON.parse(String(body)) : null; calls.push([what, said]);
    const no = refuse[what.split(" ?")[0]]; if (no) return no.clone();
    if (url.includes("/devices")) { if (method === "PUT") here = { here: true, words: said.words ?? here.words, others: here.others }; if (method === "DELETE") here = said.which === "this" ? { here: false, words: false, others: here.others } : { ...here, others: 0 }; return Response.json(here); }
    if (method === "DELETE") { const id = url.split("id=")[1], removed = list.find((r) => r.id === id) ?? null; list = list.filter((r) => r.id !== id); return Response.json({ removed, key, reminders: list }); }
    if (method === "POST") { list = [reminder(1, said.text, said), ...list]; return Response.json({ status: "set", nextAt: null, key, reminders: list }); }
    return Response.json({ key, reminders: list });
  }));
});
afterEach(() => { cleanup(); removePhone(); unbindAccount(); window.location.hash = ""; delete window.jadasNative; });
const rows = () => within(screen.getByRole("region", { name: "Your reminders" })).getAllByRole("listitem").map((li) => [...li.querySelectorAll("div > span")].slice(0, 2).map((s) => s.textContent));
const toggle = (name: string) => screen.findByRole("switch", { name }), SHOW = "Show my reminders", WORDS = "Show the words on the lock screen";
const tap = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };

describe("the list", () => {
  it("shows each one with its time, and says what became of it", async () => {
    list = [reminder(1, "Stretch", { lastResult: "missed" }), reminder(2, "Water", { lastResult: "sent", days: [6] }), reminder(3, "Chicken", { ...DONE, lastResult: "sent" }), reminder(4, "Call", { ...DONE, lastResult: "no_phone" }), reminder(5, "Walk", { ...DONE, lastResult: "failed" }), reminder(6, "Swim", DONE)];
    render(<RemindersView />); await screen.findByText("Stretch");
    expect(rows()).toEqual([
      ["Stretch", "Every weekday at 8:00 am. The last one did not come, because it was more than an hour late."], ["Water", "Every Saturday at 8:00 am"], ["Chicken", "Thu, Jan 2, 2020 at 8:00 am. Sent."],
      ["Call", "Thu, Jan 2, 2020 at 8:00 am. It did not come, because reminders were off on every phone."], ["Walk", "Thu, Jan 2, 2020 at 8:00 am. It did not come, because no phone took it."],
      ["Swim", "Thu, Jan 2, 2020 at 8:00 am. It is not known if it came."],
    ]);
  });
  it("deletes one, and Undo brings it back as it was", async () => {
    list = [reminder(1, "Stretch"), reminder(2, "Water")]; render(<RemindersView />); await tap(await screen.findByRole("button", { name: "Delete Stretch" }));
    await waitFor(() => expect(rows().map(([text]) => text)).toEqual(["Water"])); await tap(await screen.findByRole("button", { name: "Undo" })); await screen.findByText("The reminder is back."); expect(rows().map(([text]) => text)).toEqual(["Stretch", "Water"]);
    expect(calls.filter(([what]) => /^(DELETE|POST)( \?|$)/.test(what))).toEqual([[`DELETE ?id=${ID(1)}`, null], ["POST", { id: ID(1), text: "Stretch", time: "08:00", date: null, days: [1, 2, 3, 4, 5], zone: ZONE }]]);
  });
  it("offers no Undo for one whose time is over, and keeps the row when the delete fails", async () => {
    list = [reminder(1, "Chicken", { ...DONE, lastResult: "sent" }), reminder(2, "Water")]; render(<RemindersView />); await tap(await screen.findByRole("button", { name: "Delete Chicken" })); await screen.findByText("Reminder deleted."); expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    refuse = { DELETE: new Response("{}", { status: 503 }) }; await tap(screen.getByRole("button", { name: "Delete Water" })); await screen.findByRole("alert"); expect(rows().map(([text]) => text)).toEqual(["Water"]);
  });
  it("puts the one that the notification was about on top, also in a page that is open already", async () => {
    list = [reminder(1, "Stretch"), reminder(2, "Water")]; window.location.hash = `#${ID(2)}`; render(<RemindersView />); expect(await screen.findByRole("heading", { name: "Water" })).toBeTruthy();
    window.location.hash = `#${ID(1)}`; expect(await screen.findByRole("heading", { name: "Stretch" })).toBeTruthy(); expect(screen.queryByRole("heading", { name: "Water" })).toBeNull();
    window.location.hash = `#${ID(9)}`; await screen.findByText("This reminder is not here any more.");
  });
  it("says so when there are none, when it cannot load them, and when nobody is signed in any more", async () => {
    const view = render(<RemindersView />); await screen.findByText("No reminders yet"); view.unmount();
    refuse = { GET: new Response("{}", { status: 503 }) }; render(<RemindersView />); await screen.findByText("Couldn’t load your reminders.");
    refuse = {}; list = [reminder(1, "Stretch")]; await tap(screen.getByRole("button", { name: "Try again" })); await screen.findByText("Stretch"); act(() => { unbindAccount(); }); expect(screen.queryByText("Stretch")).toBeNull();
  });
});

describe("this phone", () => {
  it("asks for nothing until the switch is tapped, and turns on and off", async () => {
    render(<RemindersView />); const on = await toggle(SHOW); expect([on.getAttribute("aria-checked"), phone.asked.mock.calls.length, screen.queryByRole("switch", { name: WORDS })]).toEqual(["false", 0, null]);
    await tap(on); await waitFor(async () => expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("true")); expect(phone.asked).toHaveBeenCalledTimes(1); expect(phone.address).not.toBeNull();
    const words = await toggle(WORDS); expect(words.getAttribute("aria-checked")).toBe("false"); await tap(words); await waitFor(async () => expect((await toggle(WORDS)).getAttribute("aria-checked")).toBe("true")); screen.getByText("Anyone who sees your phone can read them.");
    await waitFor(async () => expect(((await toggle(SHOW)) as HTMLButtonElement).disabled).toBe(false)); await tap(await toggle(SHOW)); await waitFor(async () => expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("false")); expect(phone.address).toBeNull();
  });
  it("shows the switch on where the phone is on already, and counts the others", async () => {
    giveAddress("https://service.test/1"); here = { here: true, words: true, others: 2 }; render(<RemindersView />); expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("true"); screen.getByText("Also on for 2 other phones or browsers.");
    await tap(screen.getByRole("button", { name: "Turn off there" })); await waitFor(() => expect(screen.queryByText(/^Also on/)).toBeNull()); expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("true"); expect(calls.at(-1)).toEqual(["DELETE /devices", { endpoint: "https://service.test/1", which: "others" }]);
  });
  it("says why it stayed off when the person says no, and what to do", async () => {
    phone.taps = "denied"; render(<RemindersView />); await tap(await toggle(SHOW)); await screen.findByRole("alert"); expect(screen.queryByRole("switch")).toBeNull(); expect(screen.getAllByText(/^Notifications are blocked for JADOS\./).length).toBeGreaterThan(0);
    phone.permission = "granted"; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("false"); expect(screen.queryByRole("alert")).toBeNull();
  });
  it("does not say that a blocked phone is on after the others were turned off from it", async () => {
    giveAddress("https://service.test/1"); phone.permission = "denied"; here = { here: true, words: false, others: 1 }; render(<RemindersView />); await screen.findByText(/^Notifications are blocked/);
    await tap(screen.getByRole("button", { name: "Turn off there" })); await waitFor(() => expect(screen.queryByText(/^Also on/)).toBeNull()); screen.getByText(/^Notifications are blocked/); expect(screen.queryByRole("switch")).toBeNull();
  });
  it("keeps the answer to a tap when the page was looked at again while the browser asked", async () => {
    let say = () => {}; phone.subscribe.mockImplementation(() => new Promise((done) => { say = () => done(giveAddress("https://service.test/9")); })); render(<RemindersView />); await tap(await toggle(SHOW));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await act(async () => { say(); }); await waitFor(async () => expect((await toggle(SHOW)).getAttribute("aria-checked")).toBe("true"));
  });
  it("has no switch in the iPhone app, or while the server cannot send", async () => {
    window.jadasNative = { isNativeIOS: true }; const view = render(<RemindersView />); await screen.findByText(/^This iPhone app cannot show these reminders yet\./); expect(screen.queryByRole("switch")).toBeNull(); view.unmount();
    delete window.jadasNative; key = null; render(<RemindersView />); await screen.findByText("Reminders cannot be sent yet."); expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("the row in Settings", () => {
  it("leads there with the number that waits, and is not there while the server cannot send", async () => {
    list = [reminder(1, "Stretch"), reminder(2, "Chicken", { ...DONE, lastResult: "sent" })]; const view = render(<RemindersRow />); const link = await screen.findByRole("link", { name: /^Reminders/ }); expect([link.getAttribute("href"), link.textContent]).toEqual(["/settings/reminders", "Reminders1 waiting"]); view.unmount();
    list = []; const free = render(<RemindersRow />); expect((await screen.findByRole("link", { name: /^Reminders/ })).textContent).toBe("RemindersThe ones you ask your coach for"); free.unmount();
    key = null; calls = []; const none = render(<RemindersRow />); await waitFor(() => expect(calls.length).toBe(1)); await act(async () => {}); expect(none.container.innerHTML).toBe("");
  });
});
