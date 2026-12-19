import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, expect, vi } from "vitest";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { openLiveTrainingSession, startTrainingSession, TRAINING_SESSIONS_KEY } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, T0, ZONE } from "@/tests/fixtures/jados-health/training";
import { begin, clock, db, elsewhere, h, held, opts, pickUp, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import { button, confirm, figures, lift, openTrain, sees, setUpScreen, tap } from "@/tests/fixtures/jados-health/training-screen";

export { USER_ID };
export * from "@/tests/fixtures/jados-health/training";
export * from "@/tests/fixtures/jados-health/training-devices";
export * from "@/tests/fixtures/jados-health/training-screen";
export const SAVED = "Saved to your account.";
export const STALE = /This changed on your other device while you were editing/;
export const FAILED = "That didn't work. Nothing was changed. Try again.";
export const DIST = "Distance (optional)";
export const EFFORT = "Effort, 1 to 10 (optional)";
export type StoredEntry = Record<string, unknown> & { queue: unknown[]; conflicts: unknown[] };

export function setUp(cfg: { ny?: boolean; quiet?: boolean } = {}): void {
  if (cfg.ny) {
    const zone = process.env.TZ;
    beforeAll(() => { process.env.TZ = "America/New_York"; });
    afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  }
  setUpScreen();
  if (cfg.quiet) beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
}
export const until = (iso: string) => (Date.parse(iso) - T0) / 60_000;
export const live = async () => (await held())[0].session;
export const sets = async () => (await live()).sets;
export const spoil = () => { db.sessions(USER_ID)[0].sets = [{ from: "another version" }]; };
export const lose = () => { db.tables.training_sessions = []; };
export const openBehind = () => openLiveTrainingSession(h, opts());
export const runForm = async () => { await openTrain(); await tap("Log run"); await button("Save run"); };
export const noCodes = () => expect(document.body.textContent).not.toMatch(/[a-z]_[a-z]/);
export const noText = (t: string | RegExp) => expect(screen.queryByText(t)).toBeNull();
export const noBtn = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
export const inputVal = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
export const isDisabled = async (name: string | RegExp) => ((await button(name)) as HTMLButtonElement).disabled;
export const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
export const actConfirm = async (btn: string | RegExp, ok: string) => { await tap(btn); await confirm(ok); };
export const removeHere = () => actConfirm("Remove from this phone", "Remove");
export const discardHere = (btn = "Discard this session") => actConfirm(btn, "Discard");
export const onOther = (id: string, body: Parameters<typeof op>[0], min = 0) => elsewhere(id, op(body, at(min)));
export const addSet = async (load = "60", reps = "5") => {
  await figures(load, reps); await tap("Complete set 1"); await button("Complete set 2");
};
export const addLater = async (load = "60", reps = "5", waitSaved = true) => {
  await figures(load, reps); await tap("Add it for later"); await button("Complete Set 1 of Squat");
  if (waitSaved) await sees(SAVED); return live();
};
export const openLiftWithSet = async () => { await lift(); return addLater(); };
export const finishLift = async (min = 45, check?: RegExp) => {
  clock(min); await tap("Finish lift"); if (check) await sees(check); await confirm("Finish"); await button("Correct details");
};
export const finishedLift = async (min = 45, waitSaved = false) => {
  await lift(); await addSet(); await finishLift(min); if (waitSaved) await sees(SAVED);
};
export const startsAgain = async () => { await tap("Start lift"); await button("Finish lift"); await sees(SAVED); };
export const seedSession = async (kind: "lift" | "run" | "ride", extra?: Parameters<typeof startTrainingSession>[3]) => {
  const start = extra ? { startedAt: at(0).toISOString() } : {};
  const { session } = await startTrainingSession(h, { kind, origin: "web", tz: ZONE, ...start }, opts(), extra);
  await sync(); return session;
};
export const seedRun = async (distanceM = 6000) => {
  const s = await seedSession("run");
  await record(s.id, { type: "details", baseRev: 1, patch: { distanceM } }); await sync(); return s;
};
export const tabletBegin = async (title?: string) => {
  await pickUp("tablet"); const { session } = await begin();
  if (title) await record(session.id, { type: "details", baseRev: 1, patch: { title } }); await sync(); return session;
};
export const waitDiscarded = () => waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
export const waitWorkouts = (n = 1) => waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(n));
export const patchMeta = async (patch: (entry: StoredEntry) => Partial<StoredEntry>) => {
  const [entry] = (await getMeta(h, TRAINING_SESSIONS_KEY)) as StoredEntry[];
  await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, ...patch(entry) }]);
};
export const editSet = async (label: string, val: string, setNum = 1) => {
  const row = (await button(`Remove Set ${setNum} of Squat`)).closest("li") as HTMLElement;
  fireEvent.change(within(row).getByLabelText(label), { target: { value: val } });
  fireEvent.click(within(row).getByRole("button", { name: "Save set" }));
};
export const takenWorkout = async () => db.insert("health_workouts", USER_ID, {
  user_id: USER_ID, modality: "strength", start_time: at(-200).toISOString(),
  end_time: at(-100).toISOString(), tz: "UTC", request_id: `training:${(await live()).id}`,
});
