/** The coach moves planned workouts: what the server reads, checks against the phone's plan, and asks back. */
import { describe, expect, it, vi } from "vitest";
import { actionsInScope } from "@/lib/coach/scope";
import { claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { joinMoves, moveWorkout } from "@/lib/coach/actions/move-workout";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

// 2027-03-08 is a Monday.
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", THU = "2027-03-11", SUN = "2027-03-14", FIRST = "Upper Body", SECOND = "Lower Body";
const m = (from: string, to: string) => ({ from, to });

describe("on the server", () => {
  const ground = (input: object, training?: object) => groundActions("u1", [{ kind: "move_workout", ...input } as never], {} as never, groundPorts({ training: training as never }));
  const plan = { covers: { from: MON, to: SUN }, days: [{ date: MON, workout: FIRST }, { date: WED, workout: SECOND }], workouts: [] };
  it("names each workout from the phone's plan", async () => {
    expect((await ground({ moves: [m(MON, TUE), m(WED, THU)], everyWeek: true }, { plan, today: MON })).actions)
      .toEqual([{ actionId: "g1", kind: "move_workout", moves: [{ ...m(MON, TUE), workout: FIRST }, { ...m(WED, THU), workout: SECOND }], everyWeek: true, flagged: [] }]);
    expect((await ground({ moves: [m(WED, TUE)] }, { plan, today: MON })).actions, "a day sooner").toHaveLength(1);
    expect((await ground({ moves: [m(WED, SUN)] }, { plan, today: MON })).actions, "the last day").toHaveLength(1);
    expect((await ground({ moves: [m(WED, "2027-03-20")] }, { plan: { ...plan, covers: undefined }, today: MON })).actions, "an app that does not say where the plan ends").toHaveLength(1);
  });
  it("asks back when the plan holds no workout there, or the day cannot be", async () => {
    for (const [moves, training, said, everyWeek] of [[[m(MON, TUE)], undefined, "could not see the training plan"], [[m(MON, TUE)], { today: MON }, "could not see the training plan"], [[m(MON, SUN), m(TUE, WED)], { plan, today: MON }, "no workout on Tue, Mar 9, so no workout moved"],
      [[m(MON, MON)], { plan, today: MON }, `I did not move ${FIRST}. The workout is on that day already.`], [[m(MON, "2027-02-30")], { plan, today: MON }, `I did not move ${FIRST}. That day is not in the calendar.`], [[m(WED, MON)], { plan, today: TUE }, `I did not move ${SECOND}. That day is over`],
      [[m(MON, WED)], { plan, today: TUE }, `I did not move ${FIRST}. ${SECOND} is on that day, and the old day is over. Pick a free day.`], [[m(WED, THU), m(MON, "2027-03-07")], { plan, today: TUE }, `I did not move ${SECOND} and ${FIRST}. ${FIRST}: Your training plan does not cover that day.`],
      [[m(MON, THU), m(WED, THU)], { plan, today: MON }, "Each workout needs a day of its own"], [[m(WED, "2027-03-15")], { plan, today: MON }, "does not cover that day"], [[m(WED, "2027-03-07")], { plan, today: "2027-03-01" }, "does not cover that day"],
      [[m(MON, "2027-03-15")], { plan, today: MON }, "less than a week away", true], [[m(MON, TUE)], { plan, today: WED }, "That day is over", true]] as const)
      expect(await ground({ moves, everyWeek }, training), said).toEqual({ actions: [], clarifications: [expect.stringContaining(said)] });
  });
  it("says at once that a week of one workout cannot move onto itself", async () => {
    const days = [MON, WED, "2027-03-15", "2027-03-17"].map((date) => ({ date, workout: "Gym" }));
    expect((await ground({ moves: [m(MON, WED)], everyWeek: true }, { plan: { days, workouts: [] }, today: MON })).clarifications).toEqual(["I did not move Gym. The workout is on that day already."]);
  });
  it("names the workout of a later week when this week's stands on another day", async () => {
    const days = [{ date: TUE, workout: SECOND }, { date: "2027-03-22", workout: FIRST }], every = { moves: [m(MON, TUE)], everyWeek: true };
    expect((await ground(every, { plan: { days, workouts: [] }, today: MON })).actions).toEqual([expect.objectContaining({ moves: [{ ...m(MON, TUE), workout: FIRST }], everyWeek: true })]);
    expect((await ground({ ...every, everyWeek: undefined }, { plan: { days, workouts: [] }, today: MON })).clarifications[0], "one time means this day").toContain("no workout on Mon, Mar 8");
  });
  describe("with runs beside the program", () => {
    const SAT = "2027-03-13", runs = [{ sport: "run", start: MON, pace: null, days: [{ date: MON, workout: "Easy run" }, { date: THU, workout: "Steady run" }, { date: SAT, workout: "Long run", easier: true }, { date: "2027-03-20", workout: "Long run" }] }], both = { ...plan, runs };
    const ask = async (moves: object[], over = {}) => { const { actions, clarifications } = await ground({ moves, ...over }, { plan: both, today: MON }); return (actions as { moves?: object[] }[])[0]?.moves ?? clarifications[0]; };
    it("finds the run by its day, and by its name on a day that has two", async () => {
      expect(await ask([m(SAT, SUN)])).toEqual([{ ...m(SAT, SUN), workout: "Long run" }]); expect(await ask([m(WED, SAT)]), "a lift can stand on the day of a run").toEqual([{ ...m(WED, SAT), workout: SECOND }]);
      for (const [workout, found] of [["Easy run", "Easy run"], ["my easy run", "Easy run"], ["run", "Easy run"], ["the run", "Easy run"], ["upper body", FIRST]]) expect(await ask([{ ...m(MON, TUE), workout }]), workout).toEqual([{ ...m(MON, TUE), workout: found }]);
      expect(await ask([{ ...m(SAT, SUN), workout: "Easier long run" }], { everyWeek: true })).toEqual([{ ...m(SAT, SUN), workout: "Long run" }]);
      expect(await ask([m(SAT, "2027-03-21")]), "to the end of its own plan").toEqual([{ ...m(SAT, "2027-03-21"), workout: "Long run" }]);
    });
    it("asks which one, and moves nothing that they did not name", async () => {
      expect(await ask([m(MON, TUE)])).toBe(`Your plan has ${FIRST} and Easy run on Mon, Mar 8, so no workout moved yet. Which one do you mean?`);
      expect(await ask([{ ...m(WED, SAT), workout: "Long run" }])).toBe(`Your plan has ${SECOND} on Wed, Mar 10, not Long run, so no workout moved. Which one do you mean?`);
      expect(await ask([m(TUE, WED)])).toBe("Your plan has no workout on Tue, Mar 9, so no workout moved. Which one do you mean?"); expect(await ask([m(SAT, "2027-04-05")])).toBe("I did not move Long run. Your training plan does not cover that day.");
    });
    it("moves the run and not the workout of a program that has nearly its name", () => {
      const days = [{ date: MON, workout: "Easy Run" }, { date: WED, workout: SECOND }], hybrid = { ...both, days }, a = (...moves: object[]) => ({ kind: "move_workout", moves }), run = { ...m(MON, TUE), workout: "Easy run" }, lift = { ...m(WED, THU), workout: SECOND };
      expect(joinMoves([a(run, lift)], hybrid as never)).toEqual([a(run), a(lift)]); expect(joinMoves([a(lift, { ...run, workout: "Easy Run" })], hybrid as never)).toEqual([a(lift, { ...run, workout: "Easy Run" })]);
    });
    it("moves none while one of them is a question, and never says that nothing moved when another plan did", async () => {
      const a = (...moves: object[]) => ({ kind: "move_workout", moves }), all = async (...actions: object[]) => { const { actions: done, clarifications } = await groundActions("u1", joinMoves(actions as never, both as never) as never, {} as never, groundPorts({ training: { plan: both, today: MON } as never })); return [(done as unknown as { moves: { workout: string }[] }[]).map((x) => x.moves.map((y) => y.workout)), clarifications]; };
      expect(await all(a(m(MON, TUE), m(SAT, SUN)))).toEqual([[], [`Your plan has ${FIRST} and Easy run on Mon, Mar 8, so no workout moved yet. Which one do you mean?`]]);
      expect(await all(a(m(TUE, WED), m(SAT, SUN)))).toEqual([[], ["Your plan has no workout on Tue, Mar 9, so no workout moved. Which one do you mean?"]]);
      expect(await all(a(m(WED, "2027-04-20"), m(SAT, SUN)))).toEqual([[["Long run"]], [`I did not move ${SECOND}. Your training plan does not cover that day.`]]);
      expect(await all(a(m(WED, THU), m(SAT, SUN)), { ...a({ ...m(MON, TUE), workout: "Easy run" }), everyWeek: true }), "one time and weekly in one answer").toEqual([[[SECOND], ["Long run"], ["Easy run"]], []]);
    });
    it("makes one action for each plan", () => {
      const a = (...moves: object[]) => ({ kind: "move_workout", moves }), lift = { ...m(MON, TUE), workout: FIRST }, run = { ...m(MON, TUE), workout: "Easy run" };
      expect(joinMoves<{ kind: string }>([a(lift, run), { kind: "log_water" }, a(m(SAT, SUN))], both as never)).toEqual([a(lift), a(run, m(SAT, SUN)), { kind: "log_water" }]);
      expect(joinMoves([a(m(MON, TUE), m(WED, THU))], both as never)).toEqual([a(m(MON, TUE), m(WED, THU))]);
    });
  });
  it("reads the provider's shape, and no other word for how often", () => {
    const read = (...stringArgs: string[]) => coachActionWireSchemaFor(MON).safeParse({ kind: "move_workout", stringArgs }).data, pair = `${MON} to ${TUE}`;
    expect(read("once", pair)).toEqual({ kind: "move_workout", moves: [m(MON, TUE)] }); expect(read(pair), "no word is one time").toEqual(read(" once ", ` ${pair} `)); expect(read("Once", pair, "", " "), "blanks and capitals").toEqual(read(pair));
    expect(read(`Mon ${MON} to Tue ${TUE}`, `Wednesday, ${WED} to ${THU}`), "as the plan writes its days").toEqual(read(pair, `${WED} to ${THU}`));
    expect(read("weekly", pair, `${WED} -> ${THU}`)).toEqual({ kind: "move_workout", moves: [m(MON, TUE), m(WED, THU)], everyWeek: true });
    for (const said of [`${pair} Long run`, `${pair}: Long run`, `${pair} (Long run)`, `${pair}, Long run`, `Mon ${MON} -> Tue ${TUE} — Long run`]) expect(read("once", said), said).toEqual({ kind: "move_workout", moves: [{ ...m(MON, TUE), workout: "Long run" }] });
    expect(read("once", `${pair} "Long run"`)).toEqual({ kind: "move_workout", moves: [{ ...m(MON, TUE), workout: "Long run" }] }); for (const said of [`${pair} (Tue)`, `${pair}, Tuesday`]) expect(read("once", said), said).toEqual({ kind: "move_workout", moves: [m(MON, TUE)] });
    for (const bad of [["once", `${pair} weekly`], ["monthly", pair], ["once"], ["once", "weekly", pair], ["once", "Monday to Tuesday"], ["once", TUE], ["once", ...Array<string>(8).fill(pair)]]) expect(read(...bad), bad.join()).toBeUndefined();
  });
  it("makes one of several in one answer, so that none swaps another on the way", () => {
    const one = { kind: "move_workout", moves: [m(THU, WED)] }, two = { kind: "move_workout", moves: [m(WED, TUE)] }, water = { kind: "log_water" }, weekly = { ...two, everyWeek: true };
    expect(joinMoves<{ kind: string }>([one, water, two])).toEqual([{ kind: "move_workout", moves: [m(THU, WED), m(WED, TUE)] }, water]); expect(joinMoves([weekly, { ...one, everyWeek: true }])).toEqual([{ ...weekly, moves: [m(WED, TUE), m(THU, WED)] }]);
    for (const same of [[], [water], [one, water], [one, weekly], [{ ...one, moves: [MON, TUE, WED, THU, SUN].map((d) => m(d, MON)) }, { ...two, moves: [MON, TUE, WED].map((d) => m(d, SUN)) }]]) expect(joinMoves<{ kind: string }>(same)).toEqual(same);
    expect(joinMoves([one, one]), "the same one twice").toEqual([one]);
  });
  it("names what moves on the card and in the history", () => {
    const { card, history } = moveWorkout, a = { kind: "move_workout" as const, actionId: "a", flagged: [], moves: [{ ...m(MON, TUE), workout: FIRST }] }, two = { ...a, moves: [...a.moves, { ...m(WED, THU), workout: SECOND }] }, every = { everyWeek: true };
    expect([a, { ...a, ...every }, two, { ...two, ...every }].map(card.title)).toEqual([`Moved ${FIRST} to Tue, Mar 9`, `Moved ${FIRST} to Tuesdays`, "Moved 2 workouts", "Moved 2 workouts, every week"]);
    expect(card.lines!(a)).toEqual([]); expect(card.lines!(two).map((l) => l.name)).toEqual([`${FIRST} to Tue, Mar 9`, `${SECOND} to Thu, Mar 11`]); expect(card.lines!({ ...two, ...every })[1].name).toBe(`${SECOND} to Thursdays`);
    expect(history({ ...two, ...every })).toBe(` ${FIRST} ${MON} → ${TUE}; ${SECOND} ${WED} → ${THU} every week`);
  });
  it("belongs to the main coach and to the Today and Body pages, not to a meal card", () => {
    const action = { kind: "move_workout" as const, moves: [m(MON, TUE)] };
    expect([undefined, { kind: "page", page: "today" }, { kind: "page", page: "body" }, { kind: "page", page: "foods" }, { kind: "component", slotId: "meal-1", date: MON }].map((scope) => actionsInScope([action], scope as never).length)).toEqual([1, 1, 1, 1, 0]);
    expect(buildSystemPrompt({ today: MON, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/move_workout \{ stringArgs[\s\S]*Call get_training first/);
  });
});

describe("in a turn", () => {
  const plan = { days: [{ date: MON, workout: FIRST }, { date: WED, workout: SECOND }], workouts: [] };
  const turn = async (req: object, { moves = [["once", `${MON} to ${TUE}`]], text = "Moved it." }: { moves?: string[][]; text?: string } = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    const generate = vi.fn().mockResolvedValue({ kind: "final", text, actions: moves.map((stringArgs) => ({ kind: "move_workout", stringArgs })) });
    try {
      const out = await runFakeTurn(makeFakeDb({ tables: {} }).client, "u-move", { threadId: null, messageId: crypto.randomUUID(), text: "I can't train Monday, move it", now: "2027-03-09T02:00:00Z", tz: "America/Denver", ...req } as never,
        { generate: generate as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: MON, nutrients: [] }) } as never, now: () => 0 });
      return { said: JSON.stringify(out), out: out as unknown as { actions: { moves: object[] }[]; messages: { role: string; content: string }[] } };
    } finally { vi.unstubAllEnvs(); }
  };
  it("carries the plan of the question to the answer, and the person's own date", async () => {
    expect((await turn({ trainingPlan: plan })).said).toContain(`"workout":"${FIRST}"`);
    const { said } = await turn({}); expect(said).toContain("could not see the training plan"); expect(said).not.toContain(`"workout"`);
    expect((await turn({ trainingPlan: plan }, { moves: [["once", `${MON} to 2027-03-07`]] })).said, "it is still Monday in Denver").toContain("That day is over");
    expect((await turn({ trainingPlan: plan, scope: { kind: "page", page: "today", date: "2027-03-20" } })).said, "the day on screen is not today").toContain(`"workout":"${FIRST}"`);
  });
  it("makes one card of moves that the model sent apart", async () => {
    const { out } = await turn({ trainingPlan: plan }, { moves: [["once", `${WED} to ${TUE}`], ["once", `${MON} to ${WED}`]] });
    expect(out.actions).toHaveLength(1); expect(out.actions[0].moves).toEqual([{ ...m(WED, TUE), workout: SECOND }, { ...m(MON, WED), workout: FIRST }]);
  });
  it("always says why nothing moved, whatever words the answer had for it", async () => {
    const text = `Done. ${FIRST} is on Tuesday now. Do you want that every week?`;
    for (const [req, why] of [[{}, "could not see the training plan"]] as const) {
      const { out } = await turn(req, { text }); expect(out.actions).toEqual([]);
      const answer = out.messages.findLast((x) => x.role === "assistant")!.content; expect(answer).toContain(why); expect(answer).not.toContain("is on Tuesday now");
    }
    const { out } = await turn({ trainingPlan: plan }, { text, moves: [["once", `${MON} to ${TUE}`], ["weekly", `${THU} to ${SUN}`]] });
    expect(out.actions).toHaveLength(1); expect(out.messages.findLast((x) => x.role === "assistant")!.content, "one of two").toContain("no workout on Thu, Mar 11");
    for (const claim of ["Swapped them.", "I've rescheduled your run.", "Pushed it to Friday.", "Shifted your lift to Friday.", "I switched the two.", "I swapped Upper Body and Lower Body.", "Switched both", "I've pushed your workout back a day."]) expect(claimsAction(claim), claim).toBe(true);
    for (const plain of ["Your push day is on Friday.", "You swapped them last week.", "I swapped the soy sauce for coconut aminos so it stays gluten free.", "I shifted the carbs toward your post-workout meal, since that is when you eat most.", "I swapped them for black beans.", "Swapped the rice for quinoa: 30 g protein."]) expect(claimsAction(plain), plain).toBe(false);
  });
});
