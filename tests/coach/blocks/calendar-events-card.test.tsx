// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderBlock } from "@/components/coach/blocks";
import type { CalendarEvent, CalendarEventsBlockV1 } from "@/lib/coach/blocks/calendar-events";
import { eventsIcs } from "@/lib/ics";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";

const RUN: CalendarEvent = { title: "Easy run", date: "2026-09-22", start: "07:00", minutes: 45, note: "Keep it slow, and breathe." };
const DINNER: CalendarEvent = { title: "Dinner; rice, eggs", date: "2026-09-22", start: "23:30", minutes: 60 };
const block = (events: CalendarEvent[], tz = "America/Denver"): CalendarEventsBlockV1 => ({ kind: "calendar_events", v: 1, id: "card-1", tz, events });
const show = (...args: Parameters<typeof block>) => render(renderBlock(block(...args), blockContext())!);
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the card with events for their calendar", () => {
  it("shows each event in the zone it was made for, and opens it filled in at Google", () => {
    show([RUN, DINNER]);
    expect(screen.getByText("Tue, Sep 22, 7:00 AM to 7:45 AM")).toBeTruthy(); expect(screen.getByText("Tue, Sep 22, 11:30 PM to 12:30 AM")).toBeTruthy(); expect(screen.getByText("Keep it slow, and breathe.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Add Easy run to Google Calendar" }), url = new URL(link.getAttribute("href")!);
    expect([url.origin, url.pathname]).toEqual(["https://calendar.google.com", "/calendar/render"]);
    expect(Object.fromEntries(url.searchParams)).toEqual({ action: "TEMPLATE", text: "Easy run", dates: "20260922T130000Z/20260922T134500Z", ctz: "America/Denver", details: "Keep it slow, and breathe." });
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noreferrer"]);
  });
  it("hands one file with every event to the phone's share menu", async () => {
    const share = vi.fn(async (_: { files: File[] }) => undefined); vi.stubGlobal("navigator", { share, canShare: () => true });
    show([RUN, DINNER]); fireEvent.click(screen.getByRole("button", { name: "Add all to Apple or another calendar" })); await settle();
    const file = share.mock.calls[0][0].files[0]; expect([file.name, file.type]).toEqual(["events.ics", "text/calendar"]);
    const text = await new Promise<string>((done) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.readAsText(file); });
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    for (const line of ["UID:card-1-0@meal-companion.local", "UID:card-1-1@meal-companion.local", "DTSTART:20260922T130000Z", "DTEND:20260923T063000Z", "SUMMARY:Dinner\\; rice\\, eggs", "DESCRIPTION:Keep it slow\\, and breathe."]) expect(text).toContain(`${line}\r\n`);
    expect(screen.getByRole("button").dataset.status).toBe("success");
  });
  it("downloads the file where there is no share menu, or where the menu fails", async () => {
    for (const phone of [{}, { share: () => Promise.reject(new DOMException("no", "NotAllowedError")), canShare: () => true }]) {
      const page = { href: "" }; vi.stubGlobal("navigator", phone); vi.stubGlobal("location", page);
      show([RUN]); const button = screen.getByRole("button", { name: "Add to Apple or another calendar" }); fireEvent.click(button); await settle();
      expect(page.href.startsWith("data:text/calendar;charset=utf-8;base64,")).toBe(true); expect(button.dataset.status).toBe("success"); cleanup();
    }
  });
  it("does nothing more when they close the share menu", async () => {
    const page = { href: "" }; vi.stubGlobal("location", page); vi.stubGlobal("navigator", { share: () => Promise.reject(new DOMException("closed", "AbortError")), canShare: () => true });
    show([RUN]); const button = screen.getByRole("button"); fireEvent.click(button); await settle(); expect([button.dataset.status, page.href]).toEqual([undefined, ""]);
  });
  it("draws nothing for a zone or a time that the phone does not know", () => {
    for (const odd of [block([RUN], "Mars/Base"), block([{ ...RUN, date: "2026-02-31" }])]) { expect(show(odd.events, odd.tz).container.textContent).toBe(""); cleanup(); }
  });
});

describe("the calendar file", () => {
  it("is a valid calendar with one event at a moment in time", () => {
    const start = new Date("2026-09-22T13:00:00Z"), text = eventsIcs([{ uid: "a", title: "Run\nEND:VEVENT", start, end: new Date(start.getTime() + 60_000) }], new Date("2026-09-21T00:00:00Z"));
    expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true); expect(text.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n")).toBe(true);
    expect(text).toContain("SUMMARY:Run\\nEND:VEVENT\r\n"); expect(text).toContain("DTSTAMP:20260921T000000Z\r\n"); expect(text).not.toContain("DESCRIPTION");
  });
});
