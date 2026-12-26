/** The coach changes the exercises of a planned workout: what the server reads, checks against the phone's plan, and asks back. */
import { describe, expect, it, vi } from "vitest";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { changeExercisesOf, joinChanges } from "@/lib/coach/actions/change-exercises";
import { intentFallbackReason } from "@/lib/coach/intent";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { groundPorts } from "./action-golden/ground-corpus";
import { claimsPlanChange, hasWorkout, mayMeanThePlan, onlyInTheChat, PLAN_NOT_CHANGED } from "@/lib/server/coach-turn/plan-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

// 2027-03-08 is a Monday.
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", FRI = "2027-03-12", MON2 = "2027-03-15", FIRST = "Upper Body", SECOND = "Lower Body";
const kindOf = { kind: "lift" as const, minutes: 35, guide: null };
const plan: TrainingPlan = { days: [{ date: MON, workout: FIRST }, { date: WED, workout: SECOND }, { date: FRI, workout: "Gym" }, { date: MON2, workout: FIRST, exercises: ["Dumbbell gorilla row", "Dead bug"] }],
  workouts: [{ ...kindOf, name: FIRST, exercises: ["Dumbbell floor press", "Dumbbell bent-over row"] }, { ...kindOf, name: SECOND, exercises: ["Goblet squat", "Dumbbell glute bridge"] }, { ...kindOf, kind: null, name: "Gym", exercises: [] }] };
const swap = { remove: "Goblet squat", add: "Dumbbell reverse lunge" };

describe("on the server", () => {
  const ground = (input: object, training: object | undefined = { plan, today: MON }) => groundActions("u1", [{ kind: "change_exercises", ...input } as never], {} as never, groundPorts({ training: training as never }));
  const made = async (input: object) => (await ground(input)).actions[0];
  it("changes one day, or every week, and takes the next day that has the workout when nobody said", async () => {
    expect((await ground({ workout: SECOND, date: WED, changes: [swap] })).actions).toEqual([{ actionId: "g1", kind: "change_exercises", workout: SECOND, date: WED, changes: [swap], flagged: [] }]);
    expect(await made({ workout: SECOND, date: WED, everyWeek: true, changes: [swap] }), "a day that says which one").not.toHaveProperty("date");
    expect(await made({ workout: "lower  body", changes: [swap] })).toMatchObject({ workout: SECOND, date: WED }); expect(await made({ date: WED, changes: [swap] })).toMatchObject({ workout: SECOND, date: WED });
    expect(await made({ date: WED, everyWeek: true, changes: [swap] })).toMatchObject({ workout: SECOND });
    expect((await ground({ workout: FIRST, changes: [{ add: "Plank" }] }, { plan, today: TUE })).actions[0], "this Monday is over").toMatchObject({ date: MON2 });
  });
  it("goes by the exercises of that very day", async () => {
    expect(await made({ workout: FIRST, date: MON2, changes: [{ remove: "Dead bug" }] })).toMatchObject({ date: MON2 });
    expect((await ground({ workout: FIRST, date: MON2, changes: [{ remove: "Dumbbell floor press" }] })).clarifications).toEqual([`I did not change ${FIRST}. Dumbbell floor press is not in that workout. It has Dumbbell gorilla row, Dead bug.`]);
    expect((await ground({ workout: FIRST, everyWeek: true, changes: [{ remove: "Dead bug" }] })).clarifications[0]).toContain("Dead bug is not in that workout");
  });
  it("knows which exercise the words mean, when they can mean one only", async () => {
    expect(await made({ workout: SECOND, changes: [{ remove: "squats", add: "reverse lunge" }, { remove: "GLUTE BRIDGE" }] })).toMatchObject({ changes: [{ remove: "Goblet squat", add: "Reverse lunge" }, { remove: "Dumbbell glute bridge" }] });
    expect((await ground({ workout: FIRST, changes: [{ remove: "dumbbell" }] })).clarifications[0], "two of them").toContain("dumbbell is not in that workout");
    const body = { days: [{ date: WED, workout: SECOND }], workouts: [{ ...kindOf, name: SECOND, exercises: ["Superman pull", "Dumbbell single-leg deadlift", "Forearm plank", "Push-up", "Pike push-up"] }] };
    for (const [said, is] of [["pull ups", "pull ups"], ["leg lifts", "leg lifts"], ["arms", "arms"], ["pushups", "Push-up"], ["push up", "Push-up"], ["pike pushup", "Pike push-up"], ["planks", "Forearm plank"], ["single leg deadlifts", "Dumbbell single-leg deadlift"], ["--", "--"]]) {
      const { actions, clarifications } = await ground({ workout: SECOND, changes: [{ remove: said }] }, { plan: body, today: MON });
      if (is === said) expect(clarifications[0], said).toContain(`${said} is not in that workout`); else expect(actions[0], said).toMatchObject({ changes: [{ remove: is }] });
    }
    const single = { days: [{ date: WED, workout: SECOND }], workouts: [{ ...kindOf, name: SECOND, exercises: ["Push-up"] }] };
    expect((await ground({ workout: SECOND, changes: [{ remove: "?", add: "Plank" }] }, { plan: single, today: MON })).clarifications[0], "no words mean nothing").toContain("? is not in that workout");
  });
  it("asks back, and changes nothing, when it cannot be", async () => {
    for (const [input, training, said] of [[{ workout: SECOND, changes: [swap] }, {}, "could not see the training plan"], [{ workout: "Leg day", date: WED, changes: [swap] }, undefined, `Which workout do you mean? Your plan has ${FIRST}, ${SECOND}, Gym.`], [{ changes: [swap] }, undefined, "Which workout do you mean?"],
      [{ workout: SECOND, date: TUE, changes: [swap] }, undefined, "no workout on Tue, Mar 9, so no exercise changed"], [{ workout: SECOND, date: MON, changes: [swap] }, undefined, `Your plan has ${FIRST} on Mon, Mar 8, not ${SECOND}`], [{ workout: FIRST, date: MON, changes: [swap] }, { plan, today: TUE }, "That day is over"],
      [{ workout: SECOND, changes: [swap] }, { plan, today: MON2 }, `${SECOND} has no day left in your plan`], [{ workout: "Gym", changes: [swap] }, undefined, "holds only the name of Gym"], [{ workout: SECOND, changes: [{ add: "goblet squat" }] }, undefined, "Goblet squat is in that workout already. It has Goblet squat, Dumbbell glute bridge."],
      [{ workout: SECOND, changes: [{ remove: "Goblet squat" }, { remove: "Dumbbell glute bridge" }] }, undefined, "one exercise at least"], [{ workout: "Leg day", changes: [swap] }, { plan: { days: [], workouts: [] }, today: MON }, "Your plan has none."]] as const)
      expect(await ground(input, training), said).toEqual({ actions: [], clarifications: [expect.stringContaining(said)] });
  });
  it("reads the provider's shape, however a change is written", () => {
    const read = (over: object) => coachActionWireSchemaFor(MON).safeParse({ kind: "change_exercises", name: SECOND, ...over }).data, one = (text: string) => (read({ stringArgs: [text] }) as { changes: object[] } | undefined)?.changes;
    expect(read({ date: WED, stringArgs: ["Goblet squat -> Dumbbell reverse lunge"] })).toEqual({ kind: "change_exercises", workout: SECOND, date: WED, changes: [swap] });
    expect(read({ stringArgs: [" Weekly ", " ", " + Plank "] }), "no day is made up").toEqual({ kind: "change_exercises", workout: SECOND, everyWeek: true, changes: [{ add: "Plank" }] });
    expect(read({ date: `Wed ${WED}`, stringArgs: ["once", "+ Plank"] })).toEqual({ kind: "change_exercises", workout: SECOND, date: WED, changes: [{ add: "Plank" }] }); expect(read({ name: "", date: WED, stringArgs: ["+ Plank"] })).not.toHaveProperty("workout");
    for (const text of ["Push-up → Pike push-up", "swap: Push-up -> Pike push-up", "Swap Push-up for Pike push-up", "replace Push-up with Pike push-up", "Push-up=>Pike push-up"]) expect(one(text), text).toEqual([{ remove: "Push-up", add: "Pike push-up" }]);
    for (const text of ["- Push-up -> Pike push-up", "Push-up -> Pike push-up today only", "Push-up -> Pike push-up (just this time)", "Push-up -> Pike push-up 3x10", "Push-up --> Pike push-up, 3 sets of 10"]) expect(one(text), text).toEqual([{ remove: "Push-up", add: "Pike push-up" }]);
    for (const text of ["- Push-up", "remove Push-up", "Remove: Push-up", "drop Push-up", "Take out Push-up", "delete Push-up", "Skip Push-up", "— Push-up", "Push-up -> none", "Push-up -> (removed)", "Push-up -> skip", "Push-up -> rest day", "Push-up -> n/a", "- Push-up - 3x30s", "- Push-up, once"]) expect(one(text), text).toEqual([{ remove: "Push-up" }]);
    for (const text of ["+ Push-up", "add Push-up", "Add: Push-up", "+ Push-up - 3x30s", "+ Push-up 3 sets", "+ Push-up for 30 seconds", "none -> Push-up"]) expect(one(text), text).toEqual([{ add: "Push-up" }]); expect(one("+ 90/90 hip switch")).toEqual([{ add: "90/90 hip switch" }]); expect(one("+ Squat to press")).toEqual([{ add: "Squat to press" }]); expect(one("+ Clean and jerk")).toEqual([{ add: "Clean and jerk" }]);
    for (const text of ["Push-up", "Adductor squeeze", "Push-up to Pike push-up", "+ Push-up -> Pike push-up", "today only", "Push-up -> 4x8", "Push-up -> 3 sets", "Push-up - 3x10", "switch Push-up to 4x8", "Push-up - slow tempo", "Push-up - Pike push-up", "+ Plank, - Push-up", "Push-up -> Plank; add Dead bug", "+ 3x10", "+ Plank and remove Push-up", "+ Plank instead of Push-up", "Push-up -> lighter weight", "Push-up -> something easier", "Push-up -> keep it", "+ Plank, Dead bug", "+ 30s plank", "+ 2 min plank"]) expect(one(text), `${text}: a guess could do the opposite`).toBeUndefined();
    for (const [first, more] of [["Every Week.", ["+ Plank"]], ["weekly: + Plank", []], ["each week", ["+ Plank"]], ["from now on", ["+ Plank"]], ["+ Plank, every week", []], ["+ Plank (weekly)", []], ["+ Plank from now on.", []]] as const) expect(read({ stringArgs: [first, ...more] }), first).toMatchObject({ everyWeek: true, changes: [{ add: "Plank" }] });
    for (const bad of [{ stringArgs: [] }, { stringArgs: ["weekly"] }, { stringArgs: ["- Push-up", "Pike push-up"] }, { date: "soon", stringArgs: ["+ Plank"] }, { stringArgs: Array(8).fill("+ Plank") }, { stringArgs: ["x".repeat(130)] }]) expect(read(bad), JSON.stringify(bad)).toBeUndefined();
  });
  it("makes one ask of several for one workout, so that all of it is done, or none", () => {
    const a = (over: object) => ({ kind: "change_exercises", workout: SECOND, changes: [{ add: "Plank" }], ...over }), water = { kind: "log_water", ml: 240 }, one = a({}), two = a({ workout: "lower  BODY", changes: [{ add: "Plank" }, swap] });
    expect(joinChanges<{ kind: string }>([one, water, two])).toEqual([{ ...one, changes: [{ add: "Plank" }, swap] }, water]); expect(one.changes).toHaveLength(1);
    for (const same of [[], [water, water], [one, a({ workout: FIRST })], [one, a({ date: WED })], [one, a({ everyWeek: true })], [a({ changes: Array.from({ length: 6 }, (_, i) => ({ add: `Move ${i}` })) }), a({ changes: [{ add: "Row" }, swap] })]]) expect(joinChanges<{ kind: string }>(same)).toEqual(same);
  });
  it("leaves a wish for another exercise to the coach, and one for a meal to the quick answer", () => {
    const reason = (text: string) => intentFallbackReason({ intent: "suggest_options", confidence: 0.99, args: { kind: "meal", count: 3, fitRemaining: false }, argConfidence: {}, raw: {} } as never, text);
    expect(["no goblet squats today, give me something else", "what can I do for pull-ups?", "another exercise please"].map(reason)).toEqual(Array(3).fill("clarifying")); expect(["what can I eat before my workout?", "give me something else"].map(reason)).toEqual(["none", "none"]);
  });
  it("says on the card and in the history what changed, and when", () => {
    const { card, history } = changeExercisesOf, a = { kind: "change_exercises" as const, actionId: "a", flagged: [], workout: SECOND, date: WED, changes: [swap] }, many = { ...a, date: undefined, changes: [swap, { add: "Plank" }, { remove: "Dead bug" }] }, lines = (x: typeof a | typeof many) => card.lines!(x).map((l) => l.name);
    expect([a, { ...a, changes: [{ add: "Plank" }] }, { ...a, changes: [{ remove: "Dead bug" }] }, many].map(card.title)).toEqual(["Swapped Goblet squat for Dumbbell reverse lunge", "Added Plank", "Took out Dead bug", `Changed ${SECOND}`]);
    expect(lines(a)).toEqual([`${SECOND}, Wed, Mar 10`]); expect(lines({ ...a, date: undefined } as never)).toEqual([`${SECOND}, every week`]); expect(lines(many)).toEqual(["Every week", "Swapped Goblet squat for Dumbbell reverse lunge", "Added Plank", "Took out Dead bug"]);
    expect(history(a)).toBe(` ${SECOND} ${WED}: Goblet squat → Dumbbell reverse lunge`); expect(history(many)).toBe(` ${SECOND} every week: Goblet squat → Dumbbell reverse lunge; + Plank; - Dead bug`);
  });
  it("works from the main coach and from every page, not from a meal card, and tells the model how", () => {
    const action = { kind: "change_exercises" as const, changes: [swap] };
    expect([undefined, { kind: "page", page: "today" }, { kind: "page", page: "body" }, { kind: "page", page: "foods" }, { kind: "component", slotId: "meal-1", date: MON }].map((scope) => actionsInScope([action], scope as never).length)).toEqual([1, 1, 1, 1, 0]);
    expect(buildSystemPrompt({ today: MON, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/change_exercises \{ name, date, stringArgs[\s\S]*from `library`[\s\S]*never say that a\s+move is safe/);
  });
});

describe("in a turn", () => {
  const wire = (stringArgs: readonly string[]) => ({ kind: "change_exercises", name: SECOND, stringArgs });
  const turn = async (req: object, text: string, stringArgs: readonly string[] = ["squat -> Dumbbell reverse lunge"], actions: object[] = [wire(stringArgs)]) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    const generate = vi.fn().mockResolvedValue({ kind: "final", text, actions });
    try {
      const out = await runFakeTurn(makeFakeDb({ tables: {} }).client, `u-${crypto.randomUUID()}`, { threadId: null, messageId: crypto.randomUUID(), text: "No squats on Wednesday please", now: "2027-03-09T02:00:00Z", tz: "America/Denver", ...req } as never,
        { generate: generate as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: MON, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; blocks?: { kind: string }[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, asked: generate.mock.calls.length, out: JSON.stringify(out), answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  it("makes the change with the plan of the question, and keeps the words of the answer", async () => {
    const text = "Swapped Goblet squat for Dumbbell reverse lunge on Wednesday.", { actions, answer } = await turn({ trainingPlan: plan }, text);
    expect(actions).toEqual([expect.objectContaining({ kind: "change_exercises", workout: SECOND, date: WED, changes: [swap] })]); expect(answer).toBe(text);
  });
  it("does nothing when one of two for the same workout cannot be, and offers no food rule", async () => {
    const both = [wire(["squat -> Dumbbell reverse lunge"]), wire(["- Leg press"])], req = { trainingPlan: plan, text: "I hate goblet squats, swap them for lunges" };
    const { actions, answer } = await turn(req, "Swapped the squats and took out the leg press.", [], both); expect(actions).toEqual([]); expect(answer).toContain("Leg press is not in that workout");
    const two = await turn(req, "Both are changed.", [], [wire(["squat -> Dumbbell reverse lunge"]), wire(["+ Forearm plank"])]); expect(two.actions).toHaveLength(1); expect(two.answer, "all of it is done").toContain("Both are changed.");
    const done = await turn(req, "Swapped Goblet squat for Dumbbell reverse lunge."); expect(done.actions).toHaveLength(1); expect(done.out).not.toContain("food_named"); expect((await turn(req, "Which day do you mean?", [], [])).out, "the same words with no change").toContain("food_named");
  });
  it("gives a new workout to somebody who asked for one, and says that the plan stays", async () => {
    const text = "I added lunges and took out the pull-ups: dips 3 x 12, lunges 3 x 10, plank 60 seconds.";
    // "I added" can mean their calendar, so that check asks the model once more. The workout stays.
    expect(await turn({ trainingPlan: plan, text: "plan a workout for tomorrow without equipment" }, text, [], [])).toMatchObject({ actions: [], asked: 2, answer: `${text} ${onlyInTheChat(plan)}` });
    const plain = "Dips 3 x 12, lunges 3 x 10, plank 60 seconds."; expect((await turn({ trainingPlan: plan, text: "plan a workout for tomorrow" }, plain, [], [])).answer, "no word of a change").toBe(plain);
    expect((await turn({ trainingPlan: plan, text: "add lunges to my workout tomorrow" }, text, [], [])).answer).toBe(PLAN_NOT_CHANGED);
    const done = "Swapped Goblet squat for Dumbbell reverse lunge: lunges 3 x 10, bridges 3 x 12."; expect(await turn({ trainingPlan: plan, text: "plan a workout for Wednesday" }, done), "the plan did change").toMatchObject({ actions: [{ kind: "change_exercises" }], answer: done });
    // Without a saved plan there is none to speak of.
    expect(onlyInTheChat(plan)).toContain("your saved plan has not changed"); for (const trainingPlan of [undefined, { ...plan, workouts: [] }]) expect((await turn({ trainingPlan, text: "plan a workout for tomorrow" }, text, [], [])).answer).toBe(`${text} This workout is only here in our chat.`);
    // Of what they did, "I added it to your log" is a claim and no new workout. A workout that only names the log stays.
    expect((await turn({ trainingPlan: plan, text: "squats 3 x 10 and rows 3 x 12 done" }, "I added squats 3 x 10 and rows 3 x 12 to your log.", [], [])).answer).toBe("I have not logged that yet. Tell me the amounts once more and I will.");
    for (const named of ["I added rows 3 x 12 and squats 3 x 10, so you can put them in your log.", "I added rows, because according to your training log there were none: rows 3 x 12, squats 3 x 10.", "I added rows 3 x 12 and squats 3 x 10. When you are done I add them to your log.", "I added rows 3 x 12 and squats 3 x 10 and will add them to your log after."]) expect((await turn({ trainingPlan: plan, text: "plan a workout for tomorrow" }, named, [], [])).answer, named).toBe(`${named} ${onlyInTheChat(plan)}`);
    // Nobody asked for a new one, or it names what is saved: the model says once more what it means, and then its workout stays.
    for (const [asked, reply] of [["make my session easier", "I took out the squats: rows 3 x 10, planks 3 x 40."], ["quick workout please", "I took out the squats: rows 3 x 12, planks 3 x 40 seconds."], ["what can I do at home without weights?", "I swapped goblet squats for split squats: 3 x 12, then planks 3 x 40 seconds."], ["no squats on Wednesday please", "I replaced the squats: lunges 3 x 10, bridges 3 x 12."], ["plan my workout for tomorrow", "Here is your workout for tomorrow. I swapped squats for lunges because of your knee: lunges 3 x 10, rows 3 x 12."], ["give me a 20 minute workout", "Your 20 minute workout: squats 3 x 10, rows 3 x 12. I added planks at the end."], ["what should I train today?", "Today's workout: rows 3 x 10 and presses 3 x 8. I dropped the squats because your knee is sore."],
      ["I need a workout without squats on Wednesday", "I've updated it: I replaced the goblet squats with lunges, 3 x 10, bridges 3 x 12. Saved for Wednesday."], ["do a harder leg day", "I added deadlifts every week: deadlifts 4 x 6, squats 4 x 8."], ["give me a shorter session", `I removed the squats from ${SECOND}: rows 3 x 8, planks 3 x 40.`], ["plan a workout for tomorrow", "Done, I swapped squats for lunges: lunges 3 x 10, rows 3 x 8."]])
      expect(await turn({ trainingPlan: plan, text: asked }, reply, [], []), asked).toMatchObject({ asked: 2, answer: `${reply} ${onlyInTheChat(plan)}` });
  });
  it("asks the model again when it tells of a change and sends none", async () => {
    for (const text of ["Swapped Goblet squat for a lunge, today only. Want it every week?", "Sure. Took out the forearm plank for today.", "Done, swapped the squats for lunges today.", "Just swapped Goblet squat for a lunge.", "I just added Dead bug to Upper Body.", "I've already swapped Goblet squat for a lunge.", "Swapped your last exercise, Goblet squat, for a lunge."]) expect((await turn({ trainingPlan: plan }, text, [], [])).asked, text).toBeGreaterThan(1);
    for (const text of ["I swapped the soy sauce for coconut aminos.", "You swapped Goblet squat on Monday.", "Goblet squat is on Wednesday.", "I changed nothing. See you tomorrow at the gorilla row.", "You did 3 sets of Goblet squat. Dropped sets cost you a little.", "I swapped Goblet squat for a lunge last week.", "What if I swapped Goblet squat for a lunge?"]) expect((await turn({ trainingPlan: plan }, text, [], [])).asked, text).toBe(1);
    const own = { days: [], workouts: [{ ...kindOf, name: "Gym", exercises: ["Row", "Zercher hold"] }] }; expect(["Swapped Zercher hold for a carry.", "I changed nothing for tomorrow.", "I changed the row."].map((text) => claimsPlanChange(text, "", own))).toEqual([true, false, true]);
    const stuck = "Swapped Goblet squat for a lunge."; expect((await turn({ trainingPlan: plan }, stuck, [], [])).answer, "it says so twice").toBe("I have not changed your workout yet. Tell me which exercise to change, and in which workout, and I will.");
    expect((await turn({ trainingPlan: plan, text: "What did you change on Monday?" }, stuck, [], [])).answer, "an answer about the past").toBe(stuck);
    expect(claimsPlanChange(stuck, "Have you got anything easier than goblet squats? Swap it in", plan)).toBe(true); for (const asked of ["Have you got a swap for goblet squats?", "Did I do squats on Monday? Swap them today", "Have I done squats? Replace them"]) expect(claimsPlanChange(stuck, asked, plan), asked).toBe(true);
    for (const asked of ["Have you already swapped the squats?", "Did you change my squats?", "What has changed?"]) expect(claimsPlanChange(stuck, asked, plan), asked).toBe(false);
  });
  it("knows a new workout from a change of the plan", () => {
    for (const [asked, reply] of [["plan a workout for tomorrow without equipment", "I added lunges and took out the pull-ups: dips 3 x 12, lunges 3 x 10, plank 60 seconds."], ["plan a short session for tonight", "I changed the deadlifts to hip thrusts: 4 x 10, then rows 4 x 8."], ["can you make me a leg day?", "Squats 4 x 8. I swapped lunges for step-ups, 3 x 10."], ["I need an easy full body workout", "I took out the squats. Do rows for 3 sets and planks for 40 seconds."], ["give me another routine", "Swapped squats for a leg press, 3 sets of 12. Rows, 3 sets of 10."], ["plan my workout for tomorrow", "I added lunges and took out the squats: lunges 3 x 10, rows 3 x 12."], ["plan leg day for Friday", "I added lunges: 3 x 10, then hip thrusts 3 x 12."], ["what should I train today?", "Legs. I added lunges: squats 4 x 8, lunges 3 x 12."], ["give me leg day", "I added lunges: squats 4 x 8, lunges 3 x 12."], ["make me a plan for the gym", "I changed the squats to leg press: 3 x 12, rows 3 x 10."], ["I need an easier workout tomorrow", "I took out the squats: rows 3 x 10, planks 3 x 40."]])
      expect([hasWorkout(reply, asked), claimsPlanChange(reply, asked, plan), mayMeanThePlan(reply, asked, plan)], asked).toEqual([true, true, false]);
    // Without sets, or with those of one exercise, it is no workout. And somebody who asks for a change gets the true answer.
    for (const [asked, reply] of [["plan a workout for tomorrow", "I swapped squats for lunges."], ["swap squats for lunges in a new workout", "I swapped squats for lunges: lunges 3 x 10, rows 3 x 8."], ["add core to my workout on Monday", "I added planks: planks 3 x 40, squats 3 x 8."], ["give me a workout with lunges instead of squats", "I swapped squats for lunges: lunges 3 x 10, rows 3 x 8."], ["I need an easier workout tomorrow", "Done, I swapped squats for lunges in tomorrow's workout: 3 x 10."], ["can we do a harder leg day?", "I added deadlifts, 4 x 6, to your plan for every week."], ["give me a shorter session on Wednesday", "I removed the glute bridge from your Lower Body day, so it is 25 minutes."],
      ["I want to swap the squats for lunges in a session", "I swapped squats for lunges: lunges 3 x 10, rows 3 x 8."]])
      expect([hasWorkout(reply, asked), claimsPlanChange(reply, asked, plan)], asked).toEqual([false, true]);
  });
  it("always says why nothing changed", async () => {
    const text = "Your legs get lunges on Wednesday. Want that every week?";
    for (const [req, args, why] of [[{}, undefined, "could not see the training plan"], [{ trainingPlan: plan }, ["Leg press -> Lunge"], "Leg press is not in that workout"], [{ trainingPlan: plan, scope: { kind: "component", slotId: "meal-1", date: MON } }, undefined, "from this meal card I can only change this meal"]] as const) {
      const { actions, answer } = await turn(req, text, args as never); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("get lunges");
    }
  });
});
