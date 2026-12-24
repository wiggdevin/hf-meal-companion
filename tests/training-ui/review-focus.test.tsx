// @vitest-environment jsdom
/** Where the focus goes in a finished session's details when the pressed button goes away. Synthetic data only. */
import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { at, button, db, EFFORT, finishedLift, setUp, tap, type, USER_ID } from "./_harness";

setUp({ ny: true });

const imp = (user: string, vendorId: string, modality: "hiit" | "endurance" | "recovery", kcal: number, s: number, e: number) =>
  db.importWorkout(user, { vendorId, modality, activeKcal: kcal,
    start: at(s).toISOString(), end: at(e).toISOString(), tz: "America/New_York" });
describe("the focus after a correction or a link", () => {
  it("goes from Try again to the row it is in, when the watch workouts could not be read", async () => {
    imp(USER_ID, "WK-WATCH-3", "hiit", 310, 0, 50); await finishedLift(45, true); const real = globalThis.fetch; let fails = true;
    vi.stubGlobal("fetch", (async (to, init) => fails && String(to).includes("/import-link") ? Response.json({ error: "unavailable" }, { status: 503 }) : real(to, init)) as typeof fetch);
    await tap("Link a watch workout"); await button("Try again"); fails = false;
    await press("Try again"); await button("Link Intervals, 50 min, 1:00 PM"); await lands("Link a watch workout");
  });
  const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); fireEvent.click(b); };
  const lands = (name: string) => waitFor(() => expect(document.activeElement?.textContent).toBe(name));
  it.each(["Save details", "Cancel"])("goes back to Correct details with %s", async (name) => {
    await finishedLift(45, true); await tap("Correct details"); type(EFFORT, "7"); await press(name); await lands("Correct details");
  });
  it("goes from Link to Unlink, and from there to the list that can be opened again", async () => {
    imp(USER_ID, "WK-WATCH-2", "hiit", 310, 0, 50); await finishedLift(45, true); await tap("Link a watch workout");
    await press("Link Intervals, 50 min, 1:00 PM"); await lands("Unlink"); await press("Unlink"); await lands("Link a watch workout");
  });
});
