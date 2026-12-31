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
import { makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier } from "@/lib/training/endurance-plan";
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
  const many = (moves: { from: string; to: string; workout: string }[], everyWeek?: boolean): CoachAction => ({ actionId: crypto.randomUUID(), kind: "move_workout", moves, everyWeek, flagged: [] });
  const action = ({ everyWeek, ...over }: { from?: string; to?: string; workout?: string; everyWeek?: boolean } = {}) => many([{ from: MON, to: TUE, workout: FIRST, ...over }], everyWeek);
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
    expect(await run(action({ from: TUE, to: WED, everyWeek: true }))).toMatchObject({ notices: ["Changed 4 weeks of your plan.", `${SECOND} changed days too, in 4 weeks.`] });
  });
  it("says which other workout gave way, and in how many weeks", async () => {
    await run(action({ from: "2027-03-17", to: "2027-03-16", workout: SECOND }));
    expect(await run(action({ everyWeek: true }))).toMatchObject({ notices: ["Changed 4 weeks of your plan.", `${SECOND} is on Mon, Mar 15 now.`] }); expect(on("2027-03-15", "2027-03-16")).toEqual([SECOND, FIRST]);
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
  it("says one week, in the last week of the plan", async () => {
    expect(await applyCoachAction(action({ from: "2027-03-29", to: "2027-03-30", everyWeek: true }), { owner: A, rules: STAMP, tz: "UTC", now: new Date("2027-03-29T09:00:00Z") })).toMatchObject({ notices: ["Changed 1 week of your plan."] });
  });
  it("moves several with one card, all or none, and one Undo", async () => {
    const before = stored(), later = [{ from: MON, to: WED, workout: FIRST }, { from: WED, to: FRI, workout: SECOND }, { from: FRI, to: "2027-03-13", workout: THIRD }], a = many(later), done = await run(a);
    expect(done).toMatchObject({ status: "applied" }); expect(done).not.toHaveProperty("notices"); expect(on(MON, WED, FRI, "2027-03-13")).toEqual([null, FIRST, SECOND, THIRD]);
    await undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A }); expect(stored()).toBe(before);
    expect(await run(many([later[2], { ...later[0], to: "2027-03-07" }]))).toEqual({ status: "failed", reason: `${FIRST}: Your training plan does not cover that day.` }); expect(stored()).toBe(before);
  });
  describe("with a plan of runs", () => {
    const THU = "2027-03-11", SAT = "2027-03-13", SUN = "2027-03-14";
    const runsOn = () => Object.fromEntries(readEndurancePlan(h, "run")!.sessions.map((s) => [s.date, `${s.kind}${s.easier ? " (easier)" : ""}`]));
    const undo = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A });
    beforeEach(() => { saveEndurancePlan(h, toggleEasier(makeEndurancePlan(MON, "run", 330), "run-w1-long")); });
    it("moves a run, keeps its effort, leaves the program alone, and takes it back", async () => {
      const lifts = stored(), before = readEndurancePlan(h, "run"), a = action({ from: SAT, to: SUN, workout: "Long run" }), done = await run(a);
      expect(done).toMatchObject({ status: "applied" }); expect(done).not.toHaveProperty("notices"); expect(runsOn()).toMatchObject({ [MON]: "easy", [WED]: "steady", [SUN]: "long (easier)", "2027-03-20": "long" }); expect(runsOn()).not.toHaveProperty(SAT); expect(stored()).toBe(lifts);
      await undo(a, done); expect(readEndurancePlan(h, "run")).toEqual(before); expect(stored()).toBe(lifts);
    });
    it("moves the run and not the workout of the program that stands on the same day, and the other way round", async () => {
      expect(await run(action({ from: MON, to: TUE, workout: "Easy run" }))).toMatchObject({ status: "applied" }); expect(on(MON, TUE)).toEqual([FIRST, null]); expect(runsOn()[TUE]).toBe("easy");
      expect(await run(action({ from: WED, to: THU, workout: SECOND }))).toMatchObject({ status: "applied" }); expect(on(WED, THU)).toEqual([null, SECOND]); expect(runsOn()[WED]).toBe("steady");
    });
    it("changes places with another run", async () => {
      expect(await run(action({ from: SAT, to: WED, workout: "Long run" }))).toMatchObject({ notices: ["Steady run is on Sat, Mar 13 now."] }); expect(runsOn()).toMatchObject({ [WED]: "long (easier)", [SAT]: "steady" });
    });
    it("moves it in each week, the one that was moved before too, and keeps the runs of another week", async () => {
      saveEndurancePlan(h, moveLongRun(readEndurancePlan(h, "run")!, "run-w2-long", "2027-03-21")!);
      const before = readEndurancePlan(h, "run"), a = action({ from: SAT, to: "2027-03-12", workout: "Long run", everyWeek: true }), done = await run(a);
      expect(done).toMatchObject({ status: "applied", notices: ["Changed 4 weeks of your plan."] }); expect(Object.entries(runsOn()).filter(([, k]) => k.startsWith("long")).map(([d]) => d)).toEqual(["2027-03-12", "2027-03-19", "2027-03-26", "2027-04-02"]);
      await undo(a, done); expect(readEndurancePlan(h, "run")).toEqual(before);
      expect(await run(action({ from: "2027-03-15", to: SUN, workout: "Easy run" })), "into the week before").toMatchObject({ status: "applied" }); expect(runsOn()).toMatchObject({ [MON]: "easy", [SUN]: "easy" });
    });
    it("changes nothing when the plan changed since then, or the day is not in it", async () => {
      const a = action({ from: SAT, to: SUN, workout: "Long run" }), done = await run(a); await run(action({ from: WED, to: THU, workout: "Steady run" })); await expect(undo(a, done)).rejects.toThrow("Your training plan changed");
      saveEndurancePlan(h, makeEndurancePlan("2027-03-09", "run", null)); await expect(undo(a, done)).rejects.toThrow("Your training plan changed");
      expect(await run(action({ from: "2027-04-03", to: "2027-04-06", workout: "Long run" }))).toMatchObject({ status: "failed" }); expect(await run(action({ from: SUN, to: "2027-04-06", workout: "Long run" }))).toEqual({ status: "failed", reason: "Your training plan does not cover that day." });
    });
    it("moves a run without any program", async () => {
      localStorage.removeItem(`smc:u:${A}:${PROGRAM_DOC_KEY}`); expect(await run(action({ from: SAT, to: SUN, workout: "Long run" }))).toMatchObject({ status: "applied" }); expect(runsOn()[SUN]).toBe("long (easier)");
    });
  });
  it("takes today from the person's own time zone", async () => {
    const back = action({ from: WED, to: MON, workout: SECOND }), at = (tz: string) => applyCoachAction({ ...back, actionId: crypto.randomUUID() }, { owner: A, rules: STAMP, tz, now: new Date("2027-03-09T02:00:00Z") });
    expect(await at("UTC")).toMatchObject({ status: "failed", reason: expect.stringContaining("That day is over") }); expect(await at("America/Denver")).toMatchObject({ status: "applied" });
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
