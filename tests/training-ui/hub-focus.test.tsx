// @vitest-environment jsdom
/** Where the focus goes when a session opens over the Train page and closes again. Synthetic data only. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { button, finishedLift, openTrain, setUp, tap } from "./_harness";

setUp({ ny: true });

describe("the focus, when a session takes the place of the list or gives it back", () => {
  const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); fireEvent.click(b); };
  const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
  it.each([["Start lift", "Lift", "Discard lift"], ["Start ride", "Ride", "Discard ride"]])("%s goes to the session, and its discard to Start lift", async (start, name, discard) => {
    await openTrain(); await press(start); await button(discard); await waitFor(() => expect(at()).toBe(name));
    expect(document.activeElement?.contains(await button(discard))).toBe(true);
    await press(discard); await press("Discard"); await button("Start lift"); await waitFor(() => expect(at()).toBe("Start lift"));
  });
  it("Done goes back to Start lift", async () => {
    await finishedLift(); await press("Done"); await button("Start lift"); await waitFor(() => expect(at()).toBe("Start lift"));
  });
  it.each([["Programs", /^Lift.*Mar 10/], ["History", /^Lift$/]])("a row opened under %s keeps the focus while it stays, or gives it to the session, and has it again at Close", async (tab, there) => {
    await finishedLift(45, true); await tap("Close"); fireEvent.click(await screen.findByRole("tab", { name: tab }));
    await press(/^Lift.*Mar 10/); await button("Correct details"); await waitFor(() => expect(at()).toMatch(there));
    await press("Close"); await button("Start lift"); await waitFor(() => expect(at()).toMatch(/^Lift.*Mar 10/));
  });
});
