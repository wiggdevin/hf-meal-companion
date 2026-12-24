/** The coach changes the exercises of a planned workout: what the server reads, checks against the phone's plan, and asks back. */
import { describe, expect, it, vi } from "vitest";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { changeExercisesOf } from "@/lib/coach/actions/change-exercises";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { groundPorts } from "./action-golden/ground-corpus";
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
    for (const text of ["Push-up → Pike push-up", "swap: Push-up -> Pike push-up", "Swap Push-up for Pike push-up", "replace Push-up with Pike push-up", "Push-up - Pike push-up", "Push-up=>Pike push-up"]) expect(one(text), text).toEqual([{ remove: "Push-up", add: "Pike push-up" }]);
    for (const text of ["- Push-up", "remove Push-up", "Remove: Push-up", "drop Push-up"]) expect(one(text), text).toEqual([{ remove: "Push-up" }]);
    for (const text of ["+ Push-up", "add Push-up", "Add: Push-up", "Push-up"]) expect(one(text), text).toEqual([{ add: "Push-up" }]); expect(one("Adductor squeeze"), "its own name").toEqual([{ add: "Adductor squeeze" }]);
    for (const bad of [{ stringArgs: [] }, { stringArgs: ["weekly"] }, { date: "soon", stringArgs: ["+ Plank"] }, { stringArgs: Array(8).fill("+ Plank") }, { stringArgs: ["x".repeat(130)] }]) expect(read(bad), JSON.stringify(bad)).toBeUndefined();
  });
  it("says on the card and in the history what changed, and when", () => {
    const { card, history } = changeExercisesOf, a = { kind: "change_exercises" as const, actionId: "a", flagged: [], workout: SECOND, date: WED, changes: [swap] }, many = { ...a, date: undefined, changes: [swap, { add: "Plank" }, { remove: "Dead bug" }] }, lines = (x: typeof a | typeof many) => card.lines!(x).map((l) => l.name);
    expect([a, { ...a, changes: [{ add: "Plank" }] }, { ...a, changes: [{ remove: "Dead bug" }] }, many].map(card.title)).toEqual(["Swapped Goblet squat for Dumbbell reverse lunge", "Added Plank", "Took out Dead bug", `Changed ${SECOND}`]);
    expect(lines(a)).toEqual([`${SECOND}, Wed, Mar 10`]); expect(lines({ ...a, date: undefined } as never)).toEqual([`${SECOND}, every week`]); expect(lines(many)).toEqual(["Every week", "Swapped Goblet squat for Dumbbell reverse lunge", "Added Plank", "Took out Dead bug"]);
    expect(history(a)).toBe(` ${SECOND} ${WED}: Goblet squat → Dumbbell reverse lunge`); expect(history(many)).toBe(` ${SECOND} every week: Goblet squat → Dumbbell reverse lunge; + Plank; - Dead bug`);
  });
  it("belongs to the main coach and to the Today and Body pages, and tells the model how", () => {
    const action = { kind: "change_exercises" as const, changes: [swap] };
    expect([undefined, { kind: "page", page: "today" }, { kind: "page", page: "body" }, { kind: "page", page: "foods" }].map((scope) => actionsInScope([action], scope as never).length)).toEqual([1, 1, 1, 0]);
    expect(buildSystemPrompt({ today: MON, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/change_exercises \{ name, date, stringArgs[\s\S]*from `library`[\s\S]*never say that a move is safe/);
  });
});

describe("in a turn", () => {
  const turn = async (req: object, text: string, stringArgs = ["squat -> Dumbbell reverse lunge"]) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    const generate = vi.fn().mockResolvedValue({ kind: "final", text, actions: [{ kind: "change_exercises", name: SECOND, stringArgs }] });
    try {
      const out = await runFakeTurn(makeFakeDb({ tables: {} }).client, "u-change", { threadId: null, messageId: crypto.randomUUID(), text: "No squats on Wednesday please", now: "2027-03-09T02:00:00Z", tz: "America/Denver", ...req } as never,
        { generate: generate as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: MON, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  it("makes the change with the plan of the question, and keeps the words of the answer", async () => {
    const text = "Swapped Goblet squat for Dumbbell reverse lunge on Wednesday.", { actions, answer } = await turn({ trainingPlan: plan }, text);
    expect(actions).toEqual([expect.objectContaining({ kind: "change_exercises", workout: SECOND, date: WED, changes: [swap] })]); expect(answer).toBe(text);
  });
  it("always says why nothing changed", async () => {
    const text = "Your legs get lunges on Wednesday. Want that every week?";
    for (const [req, args, why] of [[{}, undefined, "could not see the training plan"], [{ trainingPlan: plan }, ["Leg press -> Lunge"], "Leg press is not in that workout"], [{ trainingPlan: plan, scope: { kind: "page", page: "foods" } }, undefined, "it cannot be done from the Foods page"]] as const) {
      const { actions, answer } = await turn(req, text, args as never); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("get lunges");
    }
  });
});
