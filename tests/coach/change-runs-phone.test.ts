// @vitest-environment jsdom
/** The coach changes the plan of runs or rides: what the phone writes, and Undo. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { bindAccount } from "@/lib/device/account";
import { makeEndurancePlan, readEndurancePlan, saveEndurancePlan, toggleEasier, type Sport } from "@/lib/training/endurance-plan";
import { SCHEDULE_CHANGED } from "@/lib/training/schedule";
import { resetTestAccount } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// 2027-03-08 is a Monday.
const MON = "2027-03-08", SAT = "2027-03-13", SUN = "2027-03-14", NEXT = "2027-03-20", LONG = (date: string) => ({ date, workout: "Long run" });

let h: ReturnType<typeof bindAccount>;
type Over = Partial<Extract<CoachAction, { kind: "change_runs" }>>;
const action = (over: Over): CoachAction => ({ actionId: crypto.randomUUID(), kind: "change_runs", sport: "run", flagged: [], ...over });
const move = (from: string, to: string): CoachAction => ({ actionId: crypto.randomUUID(), kind: "move_workout", moves: [{ from, to, workout: "Long run" }], flagged: [] });
const run = async (a: CoachAction) => { const done = await applyCoachAction(a, { owner: A, rules: STAMP, tz: "UTC", now: new Date(`${MON}T09:00:00Z`) }); return { done, undo: () => undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A }) }; };
const now = (sport: Sport = "run") => readEndurancePlan(h, sport), easier = () => now()!.sessions.filter((s) => s.easier).map((s) => s.date);
beforeEach(async () => {
  localStorage.clear(); resetApplyState(); await resetTestAccount(A); h = bindAccount(A); saveEndurancePlan(h, toggleEasier(makeEndurancePlan(MON, "run", 330), "run-w1-long"));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});

describe("on the phone", () => {
  it("makes a run easier, puts one back, sets the pace, all in one, and takes it back", async () => {
    const before = now(), heard = vi.fn(); window.addEventListener(SCHEDULE_CHANGED, heard);
    const { done, undo } = await run(action({ easier: [LONG(NEXT)], planned: [LONG(SAT)], pace: 300 })); expect(done).toMatchObject({ status: "applied" }); expect([easier(), now()!.paceSecondsPerKm]).toEqual([[NEXT], 300]); expect(heard).toHaveBeenCalled();
    await undo(); expect(now()).toEqual(before); window.removeEventListener(SCHEDULE_CHANGED, heard);
    await run(action({ pace: null })); expect([easier(), now()!.paceSecondsPerKm]).toEqual([[SAT], null]);
  });
  it("starts a new plan, and Undo brings the old one back only while the new one is as it was made", async () => {
    const before = now(), one = await run(action({ start: "2027-03-15", was: MON, pace: 330, easier: [LONG(NEXT)] })); expect(now()).toEqual(toggleEasier(makeEndurancePlan("2027-03-15", "run", 330), "run-w1-long"));
    await one.undo(); expect(now()).toEqual(before);
    const two = await run(action({ start: "2027-03-15", was: MON, pace: null })); await run(move(NEXT, "2027-03-21")); await expect(two.undo()).rejects.toThrow("Your plan changed since then"); expect(now()!.start).toBe("2027-03-15");
    const first = await run(action({ sport: "ride", start: MON })); expect(now("ride")).toEqual(makeEndurancePlan(MON, "ride", null)); await first.undo(); expect(now("ride")).toBeNull();
  });
  it("starts again on the same day, and Undo brings the days and the efforts back", async () => {
    await run(move(SAT, SUN)); const before = now(), { undo } = await run(action({ start: MON, was: MON, pace: 330 })); expect(now()).toEqual(makeEndurancePlan(MON, "run", 330)); await undo(); expect(now()).toEqual(before);
  });
  it("stops the plan, and Undo brings it back while there is no other", async () => {
    const before = now(), { done, undo } = await run(action({ stop: true })); expect(done).toMatchObject({ status: "applied" }); expect(now()).toBeNull(); await undo(); expect(now()).toEqual(before);
    const again = await run(action({ stop: true })); saveEndurancePlan(h, makeEndurancePlan("2027-03-15", "run", null)); await expect(again.undo()).rejects.toThrow("Your plan changed since then"); expect(now()!.start).toBe("2027-03-15");
  });
  it("takes back only what it changed, also when that run was moved since, or the other way round", async () => {
    const change = await run(action({ easier: [LONG(NEXT)] })), moved = await run(move(NEXT, "2027-03-21")); expect(easier()).toEqual([SAT, "2027-03-21"]);
    await change.undo(); expect(easier()).toEqual([SAT]); expect(now()!.sessions.some((s) => s.date === "2027-03-21")).toBe(true); await moved.undo(); expect(now()!.sessions.some((s) => s.date === NEXT)).toBe(true);
    const paced = await run(action({ pace: 300 })); await run(action({ pace: 290 })); await expect(paced.undo()).rejects.toThrow("Your plan changed since then"); expect(now()!.paceSecondsPerKm).toBe(290);
  });
  it("stops or replaces no other plan than the one that the coach saw", async () => {
    const reason = "Your plan changed since then, so nothing changed now. Ask again.", other = makeEndurancePlan("2027-03-15", "run", 300); saveEndurancePlan(h, other);
    for (const over of [{ stop: true, was: MON }, { start: MON, was: MON, pace: 330 }, { start: MON, pace: null }] as Over[]) expect((await run(action(over))).done).toEqual({ status: "failed", reason });
    expect(now()).toEqual(other);
  });
  it("changes nothing when the plan is not the one the coach saw", async () => {
    const before = now();
    for (const [over, reason] of [[{ easier: [{ date: NEXT, workout: "Steady run" }] }, "Your plan changed since then, so nothing changed now. Ask again."], [{ easier: [LONG(SAT)] }, "Long run on Sat, Mar 13 is easier already."], [{ easier: [LONG(SUN)] }, "Your running plan has no run on Sun, Mar 14. Which one do you mean?"], [{ sport: "ride", stop: true }, "You have no cycling plan, so there is nothing to stop."]] as [Over, string][])
      expect((await run(action(over))).done, reason).toEqual({ status: "failed", reason });
    expect(now()).toEqual(before);
  });
});
