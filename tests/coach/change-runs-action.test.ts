/** The coach changes the plan of runs or rides: what the server reads, checks against the phone's plan, and asks back. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, claimsAction, coachActionWireSchemaFor, groundActions, groundedCoachActionSchema, type CoachAction } from "@/lib/coach/actions";
import { runsFirst } from "@/lib/coach/actions/change-runs";
import { verifyReply } from "@/lib/coach/verify";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

// 2027-03-08 is a Monday.
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", SAT = "2027-03-13", SUN = "2027-03-14", NEXT = "2027-03-20";
const run = { sport: "run", start: MON, pace: 330, days: [{ date: MON, workout: "Easy run" }, { date: WED, workout: "Steady run" }, { date: SAT, workout: "Long run", easier: true }, { date: NEXT, workout: "Long run" }] };
const ride = { sport: "ride", start: MON, pace: null, days: [{ date: SAT, workout: "Long ride" }] };
const plan = { days: [], workouts: [], runs: [run] }, both = { ...plan, runs: [run, ride] };

describe("what the model writes", () => {
  const read = (...stringArgs: string[]) => { const p = coachActionWireSchemaFor(MON).safeParse({ kind: "change_runs", stringArgs }); return p.success ? (({ kind: _k, ...rest }) => rest)(p.data as { kind: string }) : null; };
  it("reads each change", () => {
    expect(read("run", `easier ${SAT}`, `easier ${NEXT}`)).toEqual({ sport: "run", easier: [SAT, NEXT] }); expect(read("ride", `easier Sat ${SAT} and Sat ${NEXT}`)).toEqual({ sport: "ride", easier: [SAT, NEXT] });
    for (const said of [`as planned ${SAT}`, `planned ${SAT}`, `back to normal ${SAT}`, `not easier ${SAT}`, `As planned: ${SAT}`]) expect(read("run", said), said).toEqual({ sport: "run", planned: [SAT] });
    for (const [said, pace] of [["pace 5:30 per km", 330], ["pace 5:30", 330], ["pace: 5:30/km", 330], ["reference pace 5:30 min/km", 330], ["set pace to 5:05 per kilometer", 305], ["5:30 per km", 330]] as const) expect(read("run", said), said).toEqual({ sport: "run", pace });
    for (const said of ["pace 8:30 per mile", "pace 8:30/mi", "pace 8:30 min/mile"]) expect(read("run", said), said).toEqual({ sport: "run", pace: 317, perMile: 510 });
    for (const said of ["no pace", "pace none", "remove the pace"]) expect(read("run", said), said).toEqual({ sport: "run", pace: null });
    for (const said of [`start ${MON}`, `new plan Mon ${MON}`, `restart ${MON}`, `begin ${MON}`]) expect(read("running", said), said).toEqual({ sport: "run", start: MON });
    for (const said of ["stop", "Stop plan", "delete my running plan"]) expect(read("cycling", said), said).toEqual({ sport: "ride", stop: true });
    expect(read("run", "stop", `start ${MON}`), "a new one takes its place").toEqual({ sport: "run", start: MON }); expect(read("stop")).toEqual({ stop: true });
  });
  it("reads two changes in one string, a day before its word, and a day that follows alone", () => {
    expect(read("run", `easier ${TUE}, as planned ${SAT}`)).toEqual({ sport: "run", easier: [TUE], planned: [SAT] }); expect(read("run", `start ${MON} pace 5:30 per km`)).toEqual({ sport: "run", start: MON, pace: 330 });
    expect(read("run", `easier ${TUE}`, SAT)).toEqual({ sport: "run", easier: [TUE, SAT] }); for (const said of [`${SAT} easier`, `make ${SAT} easier`, `easier ${SAT}, no pace goal`]) expect(read("run", said), said).toEqual({ sport: "run", easier: [SAT] });
    expect(read("run", "stop running")).toEqual({ sport: "run", stop: true }); expect(read("running plan", "pace 5:40 per km for the steady runs")).toEqual({ sport: "run", pace: 340 });
  });
  it("takes nothing that can mean the opposite, or two plans at once", () => {
    for (const bad of [["run", `easier ${TUE} to ${SAT}`], ["run", `easier, not ${SAT}`], ["run", `easier ${SAT} and move it to ${SUN}`], ["run", "stop", "ride", `start ${MON}`], ["run", `easier ${TUE}`, "ride", `easier ${SAT}`], ["run", `start ${MON}`, `start ${SAT}`], ["run", "pace 5:30", "no pace"]]) expect(read(...bad), bad.join()).toBeNull();
  });
  it("takes nothing that it does not understand, and nothing without a change", () => {
    for (const bad of [["run"], [], ["run", "faster 2027-03-13"], ["run", "easier Saturday"], ["run", `easier ${SAT}`, "longer"], ["run", "pace 5"], ["run", "pace 5:75 per km"], ["run", "start Monday"], ["run", `start ${MON} or ${TUE}`], ["swim", "stop"], ["run", `stop ${SAT}`]]) expect(read(...bad), bad.join()).toBeNull();
  });
});

describe("on the server", () => {
  const ground = (input: object, training: object = { plan, today: TUE }, beside: object[] = []) => groundActions("u1", [{ kind: "change_runs", ...input }, ...beside] as never, {} as never, groundPorts({ training: training as never }));
  const first = async (...args: Parameters<typeof ground>) => { const { actions: [a], clarifications } = await ground(...args); if (!a) return clarifications[0]; const { kind: _k, actionId: _i, flagged: _f, ...rest } = a; expect(groundedCoachActionSchema.safeParse(a).success).toBe(true); return rest; };
  it("names each run, and takes the one plan that there is", async () => {
    expect(await first({ easier: [NEXT], planned: [SAT] })).toEqual({ sport: "run", easier: [{ date: NEXT, workout: "Long run" }], planned: [{ date: SAT, workout: "Long run" }] });
    expect(await first({ easier: [SAT, NEXT] }), "one of them is easier already").toEqual({ sport: "run", easier: [{ date: NEXT, workout: "Long run" }] });
    expect(await first({ sport: "ride", easier: [SAT] }, { plan: both, today: TUE })).toEqual({ sport: "ride", easier: [{ date: SAT, workout: "Long ride" }] });
    expect(await first({ stop: true }, { plan: both, today: TUE })).toBe("Is that for your running or your cycling?"); expect(await first({ stop: true })).toEqual({ sport: "run", stop: true, was: MON });
    expect(await first({ pace: 317, perMile: 510 })).toEqual({ sport: "run", pace: 317, perMile: 510 }); expect(await first({ pace: null })).toEqual({ sport: "run", pace: null });
  });
  it("starts a new plan with the pace of the old one, and says which one it takes the place of", async () => {
    expect(await first({ start: "2027-03-15" })).toEqual({ sport: "run", start: "2027-03-15", was: MON, pace: 330 });
    expect(await first({ start: "2027-03-15", easier: [NEXT], pace: 300 })).toEqual({ sport: "run", start: "2027-03-15", was: MON, pace: 300, easier: [{ date: NEXT, workout: "Long run" }] });
    expect(await first({ sport: "ride", start: TUE })).toEqual({ sport: "ride", start: TUE }); expect(await first({ sport: "run", start: TUE }, { plan: { days: [], workouts: [] }, today: TUE })).toEqual({ sport: "run", start: TUE, pace: null });
    expect(await first({ start: "2027-04-01" }, { plan, today: "2027-04-01" }), "the old one is over").toEqual({ sport: "run", start: "2027-04-01", pace: 330 });
  });
  it("means the day that a run stands on now, when the same answer moves it", async () => {
    const move = { kind: "move_workout", moves: [{ from: NEXT, to: "2027-03-21" }] };
    expect(await first({ easier: ["2027-03-21"] }, { plan, today: TUE }, [move])).toEqual({ sport: "run", easier: [{ date: NEXT, workout: "Long run" }] });
    expect(await first({ easier: ["2027-03-21"] }, { plan, today: TUE }, [{ kind: "move_workout", moves: [{ from: SAT, to: SUN }], everyWeek: true }]), "from now on").toEqual({ sport: "run", easier: [{ date: NEXT, workout: "Long run" }] });
    expect(runsFirst([{ kind: "log_water" }, move, { kind: "change_runs" }]).map((a) => a.kind)).toEqual(["log_water", "change_runs", "move_workout"]); expect(runsFirst([{ kind: "change_runs" }, { kind: "log_water" }]).map((a) => a.kind)).toEqual(["change_runs", "log_water"]);
  });
  it("asks which run is meant when the same answer moves one onto the day of another", async () => {
    const move = { kind: "move_workout", moves: [{ from: SAT, to: WED }] };
    expect(await ground({ planned: [WED] }, { plan, today: TUE }, [move])).toMatchObject({ actions: [{ kind: "move_workout" }], clarifications: ["Do you mean the steady run of Wed, Mar 10, or the long run that takes its day?"] }); expect(await first({ planned: [SAT] }, { plan, today: TUE }, [move])).toMatchObject({ planned: [{ date: SAT }] });
  });
  it("is one ask with what stands beside it, and a move beside a new plan is one of the new plan", async () => {
    const run = (more: object) => ({ kind: "change_runs", sport: "run", ...more });
    expect(runsFirst([run({ start: MON }), run({ stop: true }), run({ easier: [SAT] })])).toEqual([run({ start: MON, easier: [SAT] })]); expect(runsFirst([run({ stop: true }), { kind: "change_runs", sport: "ride", start: MON }])).toHaveLength(2); expect(runsFirst([run({ start: MON }), run({ start: SAT })])).toHaveLength(2);
    const { actions } = await ground({ sport: "run", start: "2027-03-18" }, { plan, today: TUE }, [{ kind: "move_workout", moves: [{ from: "2027-03-18", to: "2027-03-19" }] }]); expect(actions).toMatchObject([{ kind: "change_runs", was: MON }, { kind: "move_workout", moves: [{ from: "2027-03-18", to: "2027-03-19", workout: "Easy run" }] }]);
  });
  it("asks back, and changes nothing", async () => {
    for (const [input, said, over] of [
      [{ easier: [SAT] }, "could not see the training plan", { today: TUE }], [{ easier: [SUN] }, "Your running plan has no run on Sun, Mar 14. Which one do you mean?"], [{ easier: [MON] }, "Easy run on Mon, Mar 8 is over. Which one do you mean?"],
      [{ easier: [SAT] }, "Long run on Sat, Mar 13 is easier already."], [{ planned: [NEXT] }, "Long run on Sat, Mar 20 is as planned already."], [{ easier: [MON] }, "Easy run on Mon, Mar 8 is easy already.", { plan, today: MON }],
      [{ easier: [NEXT], planned: [NEXT] }, "Should Long run on Sat, Mar 20 be easier, or as planned?"], [{ pace: 330 }, "Your pace is 5:30 per km already."], [{ pace: 60 }, "A pace of 1:00 per km cannot be right. Which pace do you mean?"],
      [{ sport: "ride", pace: 330 }, "A cycling plan goes by effort, so it has no pace.", { plan: both, today: TUE }], [{ sport: "ride", easier: [SAT] }, "You have no cycling plan yet. Which day should it start? Then I make one of four weeks."],
      [{ sport: "ride", stop: true }, "You have no cycling plan, so there is nothing to stop."], [{ stop: true, easier: [NEXT] }, "Do you want to stop your running plan, or to change it?"], [{ start: MON }, "That day is over. Pick today or a later day for the new plan."],
      [{ start: "2027-02-30" }, "That day is not in the calendar."], [{ start: "2027-05-04" }, "Pick a day in the next 8 weeks for the new plan."], [{ start: "2027-03-15", easier: [SAT] }, "Your running plan has no run on Sat, Mar 13. Which one do you mean?"],
    ] as [object, string, object?][]) expect(await ground(input, over), said).toEqual({ actions: [], clarifications: [expect.stringContaining(said)] });
  });
  it("says on the card what it does", () => {
    const card = (over: object) => { const a = { kind: "change_runs", sport: "run", actionId: "a", flagged: [], ...over } as CoachAction, { card: c } = actionSpecFor("change_runs")!; return [c.title(a), ...(c.lines?.(a) ?? []).map((l) => l.name)]; };
    const long = { date: SAT, workout: "Long run" }, next = { date: NEXT, workout: "Long run" };
    expect(card({ easier: [long] })).toEqual(["Made Long run easier", "Sat, Mar 13"]); expect(card({ planned: [long] })).toEqual(["Put Long run back as planned", "Sat, Mar 13"]);
    expect(card({ easier: [long, next] })).toEqual(["Changed your running plan", "Long run, Sat, Mar 13, easier", "Long run, Sat, Mar 20, easier"]); expect(card({ pace: 317, perMile: 510 })).toEqual(["Set your pace to 5:17 per km", "That is 8:30 per mile"]);
    expect(card({ start: MON, was: "2027-02-22", pace: null })).toEqual(["Made a new running plan", "Four weeks from Mon, Mar 8", "Steady runs go by effort", "It takes the place of the plan from Mon, Feb 22"]);
    expect(card({ sport: "ride", start: MON })).toEqual(["Made a new cycling plan", "Four weeks from Mon, Mar 8"]); expect(card({ sport: "ride", stop: true })).toEqual(["Stopped your cycling plan"]);
  });
});

describe("an answer that says it is done", () => {
  it("needs the action beside it", () => {
    for (const said of ["Made tomorrow's steady run easier.", "I've made both rides easier for you.", "Done. Made your long run on Saturday easier.", "Set your pace to 5:30 per km.", "I changed your reference pace to 5:30.", "Stopped your running plan.", "I made a new four-week cycling plan from Monday.", "Started a new running plan.", "All set. Made your long run easier.", "I've put your long run back as planned.", "I made you a running plan.", "I took the pace off your steady runs.", "Your long run is now easier."])
      expect(claimsAction(said), said).toBe(true);
    for (const said of ["Your long run is easier this week.", "Easier runs have no pace goal.", "You started your running plan on Monday.", "Do you want me to make Saturday's run easier?", "A steady run made easier still counts.", "Set a pace that you can hold.", "I can make a new running plan from Monday.", "What made that run easier?", "I made your long run easier last week.", "If I made your long run easier, you would lose nothing.", "I stopped your running plan last month."])
      expect(claimsAction(said), said).toBe(false);
  });
  describe("goes through a whole turn", () => {
    const turn = async (text: string, actions: object[], req = {}) => {
      vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
      try {
        return JSON.stringify(await runFakeTurn(makeFakeDb({ tables: {} }).client, "u-runs", { threadId: null, messageId: crypto.randomUUID(), text: "make my next long run easier", now: `${TUE}T18:00:00Z`, tz: "America/Denver", trainingPlan: plan, ...req } as never,
          { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: TUE, nutrients: [] }) } as never, now: () => 0, verifyReply }));
      } finally { vi.unstubAllEnvs(); }
    };
    const change = (...stringArgs: string[]) => ({ kind: "change_runs", stringArgs });
    it("with the action, without one, and with one that cannot be", async () => {
      expect(await turn("Made your long run easier.", [change("run", `easier ${NEXT}`)])).toContain(`"easier":[{"date":"${NEXT}","workout":"Long run"}]`);
      const none = await turn("Made your long run easier.", []); expect(none).toContain("I have not changed your runs or rides yet."); expect(none).not.toContain("Made your long run easier");
      const said = await turn("Made your long run easier.", [change("run", `easier ${SUN}`)]); expect(said).toContain("has no run on Sun, Mar 14"); expect(said).not.toContain("Made your long run easier");
    });
    it("before a move of the same run", async () => {
      const said = JSON.parse(await turn("Moved it to Sunday, and made it easier.", [{ kind: "move_workout", stringArgs: ["once", `${NEXT} to 2027-03-21`] }, change("run", "easier 2027-03-21")])) as { actions: { kind: string }[] };
      expect(said.actions).toMatchObject([{ kind: "change_runs", easier: [{ date: NEXT }] }, { kind: "move_workout", moves: [{ from: NEXT, workout: "Long run" }] }]);
    });
  });
});
