// @vitest-environment jsdom
/** The coach moves a planned workout: what the phone changes, and Undo. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { writeReceipt } from "@/lib/coach/action-receipt";
import { applyCoachAction, MAYBE_DONE_REASON, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction, UNDONE_REASON } from "@/lib/coach/apply-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { readTrainingPlan } from "@/lib/coach/training-plan-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { buildProgram } from "@/lib/training/program-builder";
import { resetTestAccount } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));
const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
// 2027-03-08 is a Monday. The program trains on Monday, Wednesday and Friday.
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", FRI = "2027-03-12", NOW = new Date("2027-03-08T09:00:00Z");
const program = buildProgram({ goal: "strength", level: "some", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: MON });
const [FIRST, SECOND, THIRD] = program.days.map((d) => d.name);

describe("on the phone", () => {
  const action = (over: object = {}): CoachAction => ({ actionId: crypto.randomUUID(), kind: "move_workout", from: MON, to: TUE, workout: FIRST, flagged: [], ...over }) as CoachAction;
  const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: NOW });
  let h: ReturnType<typeof bindAccount>;
  const on = (...dates: string[]) => dates.map((date) => readTrainingPlan(h, MON)!.days.find((d) => d.date === date)?.workout ?? null);
  const stored = () => readAccountItem(h, PROGRAM_DOC_KEY);
  beforeEach(async () => {
    localStorage.clear(); resetApplyState(); await resetTestAccount(A); h = bindAccount(A); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  });

  it("moves it offline, tells what changed places, and takes it back once", async () => {
    const a = action({ to: WED }), before = stored(), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: [`${SECOND} is on Mon, Mar 8 now.`], token: { kind: "move_workout" } }); expect(on(MON, WED)).toEqual([SECOND, FIRST]);
    expect(await run(a), "the same card again changes nothing").toMatchObject({ status: "applied", notices: expect.arrayContaining([USED_BEFORE]) }); expect(on(MON, WED)).toEqual([SECOND, FIRST]);
    await undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A }); expect(stored()).toBe(before);
    expect(await run(a)).toEqual({ status: "failed", reason: UNDONE_REASON });
  });
  it("moves a later one to an earlier day, and never a second time when the first answer was lost", async () => {
    expect(await run(action({ from: FRI, to: TUE, workout: THIRD }))).toMatchObject({ status: "applied" }); expect(on(TUE, FRI)).toEqual([THIRD, null]);
    const lost = action({ to: WED }), before = stored(); writeReceipt(h, lost, "pending"); // The page closed while it was saved.
    expect(await run(lost)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON }); expect(stored()).toBe(before);
  });
  it("moves it in each week that is left", async () => {
    expect(await run(action({ everyWeek: true }))).toMatchObject({ status: "applied", notices: ["Changed 4 weeks of your plan."] }); expect(on(TUE, "2027-03-16", "2027-03-30")).toEqual([FIRST, FIRST, FIRST]);
    expect(await run(action({ from: TUE, to: WED, everyWeek: true }))).toMatchObject({ notices: ["Changed 4 weeks of your plan.", `${SECOND} took its old day in 4 weeks.`] });
  });
  it("counts the weeks in which another workout gave way", async () => {
    await run(action({ from: "2027-03-17", to: "2027-03-16", workout: SECOND }));
    expect(await run(action({ everyWeek: true }))).toMatchObject({ notices: ["Changed 4 weeks of your plan.", `${SECOND} took its old day in 1 week.`] }); expect(on("2027-03-15", "2027-03-16")).toEqual([SECOND, FIRST]);
  });
  it("changes nothing when the plan is not the one the coach saw, or the day is over", async () => {
    const before = stored();
    expect(await run(action({ workout: THIRD }))).toMatchObject({ status: "failed", reason: expect.stringContaining("Your training plan changed") });
    expect(await run(action({ from: TUE, to: WED }))).toMatchObject({ status: "failed", reason: "No workout is planned on that day." });
    expect(await run(action({ from: WED, to: "2027-03-07", workout: SECOND }))).toMatchObject({ status: "failed", reason: "Your training plan does not cover that day." });
    const aDayLater = (a: CoachAction) => applyCoachAction(a, { owner: A, rules: STAMP, tz: "UTC", now: new Date("2027-03-09T09:00:00Z") });
    expect(await aDayLater(action({ from: WED, to: MON, workout: SECOND }))).toMatchObject({ status: "failed", reason: expect.stringContaining("That day is over") });
    expect(await aDayLater(action({ to: WED })), "the other one would land on a day that is over").toMatchObject({ status: "failed", reason: expect.stringContaining("Pick a free day") }); expect(stored()).toBe(before);
  });
  it("keeps a later change when the Undo comes too late", async () => {
    const a = action(), done = await run(a); await run(action({ from: FRI, to: "2027-03-13", workout: THIRD }));
    await expect(undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A })).rejects.toThrow("Your training plan changed"); expect(on(MON, TUE, "2027-03-13")).toEqual([null, FIRST, THIRD]);
  });
  it("never touches the plan of another account", async () => {
    const a = action(), done = await run(a); unbindAccount(); h = bindAccount(B); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program)); const before = stored();
    expect(await run(action())).toEqual({ status: "failed", reason: OTHER_ACCOUNT_REASON });
    await expect(undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A })).rejects.toThrow(OTHER_ACCOUNT_REASON); expect(stored()).toBe(before);
  });
});
