// @vitest-environment jsdom
/** The coach changes the exercises of a planned workout: what the phone changes, and Undo. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { writeReceipt } from "@/lib/coach/action-receipt";
import { applyCoachAction, MAYBE_DONE_REASON, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction, UNDONE_REASON } from "@/lib/coach/apply-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { readTrainingPlan } from "@/lib/coach/training-plan-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY, readActiveProgram, routineNameForDay, workoutOn } from "@/lib/training/active-program";
import { buildProgram } from "@/lib/training/program-builder";
import { resetTestAccount } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));
const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
// 2027-03-08 is a Monday. The program trains on Monday, Wednesday and Friday.
const MON = "2027-03-08", MON2 = "2027-03-15", NOW = new Date("2027-03-08T09:00:00Z"), PLANK = "Forearm plank";
const program = buildProgram({ goal: "strength", level: "some", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: MON });
const [day] = program.days, [OLD, ...REST] = day.exercises;
let h: ReturnType<typeof bindAccount>, routine: { id: string; rev: number; name: string; exercises: string[] };
const online = () => vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
  if (init?.method !== "POST") return Response.json({ routines: [routine] });
  const sent = JSON.parse(String(init.body)); if (sent.baseRev !== routine.rev) return Response.json({}, { status: 409 });
  routine = { id: sent.id, rev: sent.baseRev + 1, name: sent.name, exercises: sent.exercises }; return Response.json({ routine });
}));
const offline = () => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
const action = (over: object = {}): CoachAction => ({ actionId: crypto.randomUUID(), kind: "change_exercises", workout: day.name, changes: [{ remove: OLD, add: PLANK }], flagged: [], ...over });
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: NOW });
const on = (date: string) => workoutOn(readActiveProgram(h), null, date)!.exercises, stored = () => readAccountItem(h, PROGRAM_DOC_KEY);
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A });
beforeEach(async () => {
  localStorage.clear(); resetApplyState(); await resetTestAccount(A); h = bindAccount(A); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program));
  routine = { id: day.routineId!, rev: 1, name: routineNameForDay(program.name, day.name), exercises: day.exercises }; online();
});

describe("on the phone", () => {
  it("changes it for every week with its saved routine, and takes both back once", async () => {
    const a = action(), before = stored(), done = await run(a);
    expect(done).toMatchObject({ status: "applied", token: { kind: "change_exercises" } }); expect(done).not.toHaveProperty("notices"); expect([on(MON), on(MON2), routine.exercises]).toEqual(Array(3).fill([PLANK, ...REST]));
    expect(await run(a), "the same card again changes nothing").toMatchObject({ status: "applied", notices: expect.arrayContaining([USED_BEFORE]) }); expect(routine.rev).toBe(2);
    await takeBack(a, done); expect(stored()).toBe(before); expect(routine).toMatchObject({ rev: 3, exercises: day.exercises }); expect(await run(a)).toEqual({ status: "failed", reason: UNDONE_REASON });
  });
  it("changes one day offline, and the coach sees it on that day only", async () => {
    offline(); const a = action({ date: MON2 }), done = await run(a); expect(done).toMatchObject({ status: "applied" }); expect(done).not.toHaveProperty("notices"); expect([on(MON), on(MON2)]).toEqual([day.exercises, [PLANK, ...REST]]);
    const plan = readTrainingPlan(h, MON)!; expect(plan.workouts[0].exercises).toEqual(day.exercises); expect(plan.days.filter((d) => d.exercises)).toEqual([{ date: MON2, workout: day.name, exercises: [PLANK, ...REST] }]);
    expect(readTrainingPlan(h, "2027-03-16")!.days.filter((d) => d.exercises), "a day that is over").toEqual([]); await takeBack(a, done); expect(JSON.parse(stored()!)).toEqual(program);
  });
  it("takes back offline what was changed online", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("/api/coach/undo") ? { undos: [], next: null } : { routines: [] }))); const before = stored(), a = action({ date: MON }), done = await run(a); expect(stored()).not.toBe(before);
    const { startRecording } = await vi.importActual<typeof import("@/lib/coach/undo-client")>("@/lib/coach/undo-client"); await startRecording(h, a, (done as { token: object }).token);
    offline(); await takeBack(a, done); expect(stored()).toBe(before); expect(await takeBack(a, done).catch((e: Error) => e.message), "once only").toEqual({ already: true });
  });
  it("changes the plan offline for every week, and says that the routine keeps its own", async () => {
    offline(); expect(await run(action())).toMatchObject({ status: "applied", notices: [`${day.name} in your saved routines may still have its old exercises.`] }); expect(on(MON)).toEqual([PLANK, ...REST]);
  });
  it("changes nothing when the plan is not the one the coach saw", async () => {
    const before = stored();
    for (const [over, reason] of [[{ workout: "Leg day" }, "Leg day is not in your program"], [{ date: "2027-03-10" }, "Your training plan changed"], [{ date: "2027-03-07" }, "That day is over"], [{ changes: [{ remove: "Leg press" }] }, "Leg press is not in that workout"]] as const) expect(await run(action(over)), reason).toMatchObject({ status: "failed", reason: expect.stringContaining(reason) });
    const lost = action(); writeReceipt(h, lost, "pending"); expect(await run(lost), "the page closed while it was saved").toEqual({ status: "failed", reason: MAYBE_DONE_REASON });
    expect(stored()).toBe(before); expect(routine.rev).toBe(1);
  });
  it("does not take it back over a later change, and says why", async () => {
    const a = action(), done = await run(a); await run(action({ changes: [{ add: OLD }] })); const later = stored();
    await expect(takeBack(a, done)).rejects.toThrow("Your training plan changed since then"); expect(stored()).toBe(later);
  });
  it("never changes the plan of another account", async () => {
    const a = action(), done = await run(a), mine = stored(); unbindAccount(); const b = bindAccount(B); writeAccountItem(b, PROGRAM_DOC_KEY, JSON.stringify(program));
    expect(await run(action())).toEqual({ status: "failed", reason: OTHER_ACCOUNT_REASON }); await takeBack(a, done).catch(() => undefined);
    expect(readAccountItem(b, PROGRAM_DOC_KEY)).toBe(JSON.stringify(program)); unbindAccount(); h = bindAccount(A); expect(stored()).toBe(mine);
  });
});
