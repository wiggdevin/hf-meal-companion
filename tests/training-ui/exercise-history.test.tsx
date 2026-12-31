// @vitest-environment jsdom
/** The sheet with everything done of one exercise, where it opens from, and the record on the finish screen. Synthetic data only. */
import { randomUUID } from "node:crypto";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { startTrainingSession } from "@/lib/training/sessions-client";
import { addSet, at, button, chooseExercise, clock, editSet, finishedLift, finishLift, gone, h, held, lift, openRow, openTrain, opts, SAVED, sees, setUp, signal, sync, tap, tapSession, ZONE } from "./_harness";

setUp({ ny: true });
const sheet = (name: string) => screen.findByRole("dialog", { name });
const again = async (load: string, from: number) => {
  await tap("Close"); clock(from); await tap("Start lift"); await chooseExercise("Squat"); await addSet(load); await finishLift(from + 30); await sees(SAVED);
};

it("opens from the name in a finished lift, and gives the keyboard back when it closes", async () => {
  await finishedLift(45, true); const name = await button("Squat"); name.focus(); fireEvent.click(name);
  const dialog = await sheet("Squat"); await within(dialog).findByText(/1 lift on Train since Mar 10, 2027/);
  expect(within(within(dialog).getByRole("region", { name: "Records" })).getAllByRole("listitem").map((r) => r.textContent))
    .toEqual([expect.stringMatching(/^60 (kg|lb), 5 repsHeaviest set, Mar 10, 2027$/), expect.stringMatching(/^About 70 (kg|lb), from 60 (kg|lb), 5 repsBest estimated one-rep max, Mar 10, 2027$/)]);
  expect(within(dialog).queryByRole("img")).toBeNull(); // One week makes no line.
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" })); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); expect(document.activeElement).toBe(name);
});
it("opens from History too, says so without a connection, and reads it once there is one", async () => {
  await finishedLift(45, true); await tap("Close"); await openRow("History"); await signal("offline");
  fireEvent.click(within(await screen.findByRole("region", { name: "Records by exercise" })).getByRole("button", { name: "Squat" }));
  const dialog = await sheet("Squat"); await within(dialog).findByText("Your history can't be read right now");
  await signal("online"); fireEvent.click(within(dialog).getByRole("button", { name: "Try again" })); await within(dialog).findByText(/1 lift on Train/);
});
it("shows every run from a run that is open, and draws a line once there are two weeks", async () => {
  const week = 7 * 24 * 60; clock(week + 30);
  for (const [from, distanceM] of [[0, 5000], [week, 6000]]) await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE, startedAt: at(from).toISOString() }, opts(),
    (s) => [{ type: "finish", at: at(from + 30).toISOString(), baseRev: s.detailsRev, details: { distanceM } }]);
  await sync();
  await openTrain(); await tapSession(/Run.*Mar 10/); await tap("See all your runs");
  const dialog = await sheet("Your runs"); await within(dialog).findByText(/2 runs on Train since Mar 10, 2027/);
  expect(within(dialog).getByRole("img", { name: /^Longest run of each week, Mar 8, 2027 to Mar 15, 2027\./ }).querySelectorAll("path")).toHaveLength(1);
});
const NEW = /^New record: Squat\. 70 (kg|lb), 5 reps\. Your heaviest set since Mar 10, 2027\.$/;
const none = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 60)); }); expect(screen.queryByText(/New record/)).toBeNull(); }; // Time for the answer to come.
/** From now on a request that this fits finds the server down. */
const down = (fits: (path: string, body: string) => boolean) => {
  const reach = globalThis.fetch;
  globalThis.fetch = async (input, init) => fits(String(input), String(init?.body)) ? Response.json({ error: "internal" }, { status: 503 }) : reach(input, init);
  return () => { globalThis.fetch = reach; };
};
/** A finished lift of the Squat that only this phone holds so far. */
const earlier = async (from: number, load: number) => {
  const setId = randomUUID(), body = { load, unit: "lb", reps: 5 } as const; clock(from + 31);
  return (await startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE, startedAt: at(from).toISOString() }, opts(), (s) => [{ type: "set_add", setId, exercise: "Squat", fields: body },
    { type: "set_complete", setId, baseRev: 1 }, { type: "finish", at: at(from + 30).toISOString(), baseRev: s.detailsRev }])).session.id;
};
it("names a record on the finish screen only when an older lift was lighter", async () => {
  await finishedLift(45, true); await sees("That's in the bank"); await none();
  await again("70", 60); await sees(NEW);
  await again("70", 120); await none();
});
it("waits with it while another lift of this phone, which could be the better one, has not been sent", async () => {
  await earlier(0, 60); await sync(); const waits = await earlier(60, 65), up = down((path, body) => path.includes(waits) || body.includes(waits));
  clock(120); await lift(); await addSet("70"); await finishLift(150); await sees(SAVED); await none();
  up(); await signal("online"); await sees(NEW); expect((await held()).map((x) => x.sync)).toEqual(["synced", "synced", "synced"]);
});
it("takes the line back when the set is corrected, even if the account can't be asked again", async () => {
  await earlier(0, 60); await sync(); clock(120); await lift(); await addSet("70"); await finishLift(150); await sees(NEW);
  down((path) => path.startsWith("/api/training/history")); await tap("Correct Set 1 of Squat"); await editSet("Weight", "50"); await sees("50 lb, 5 reps"); await sees(SAVED);
  await gone(NEW); await none();
});
