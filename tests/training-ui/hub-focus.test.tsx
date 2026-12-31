// @vitest-environment jsdom
/** Where the focus goes when a session opens over the Train page and closes again. Synthetic data only. */
import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { button, finishedLift, h, openRow, openTrain, setUp, tap } from "./_harness";

setUp({ ny: true });

describe("the focus, when a session takes the place of the list or gives it back", () => {
  const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); fireEvent.click(b); };
  const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
  it.each([["Start lift", "Lift", "Discard lift"], ["Start run", "Run", "Discard run"], ["Start ride", "Ride", "Discard ride"]])("%s goes to the session, and its discard back to the button", async (start, name, discard) => {
    await openTrain(); await press(start); await button(discard); await waitFor(() => expect(at()).toBe(name));
    expect(document.activeElement?.contains(await button(discard))).toBe(true);
    await press(discard); await press("Discard"); await button(start); await waitFor(() => expect(at()).toBe(start));
  });
  it("Done goes to today's card, which now has the lift", async () => {
    writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: "2027-03-10", count: 3, name: "Upper body" }));
    await finishedLift(); await press("Done"); await button("Start lift"); await waitFor(() => expect(at()).toBe("See what you did"));
  });
  it("Done goes to the program to start while nothing is planned", async () => {
    await finishedLift(); await press("Done"); await button("Start lift"); await waitFor(() => expect(at()).toMatch(/^Start this program/));
  });
  it("a row opened under History gives it to the session, and has it again at Close", async () => {
    await finishedLift(45, true); await tap("Close"); await openRow("History");
    await press(/^Lift.*Mar 10/); await button("Correct details"); await waitFor(() => expect(at()).toBe("Lift"));
    await press("Close"); await button("Start lift"); await waitFor(() => expect(at()).toMatch(/^Lift.*Mar 10/));
  });
});
