/** The coach logs a workout that the person did: what the server reads, which times it works out, and what it asks back. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { chainWorkouts, logWorkoutOf } from "@/lib/coach/actions/log-workout";
import { intentFallbackReason } from "@/lib/coach/intent";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

// 9:00 in the morning of Monday 2027-03-08 in New York, where the clocks go forward on the 14th.
const DAY = "2027-03-08", BEFORE = "2027-03-07", NY = "America/New_York", NOW = new Date("2027-03-08T14:00:30Z"), run = { name: "Run", minutes: 30, sport: "cardio" };
const saved = (over: object = {}) => ({ id: "w1", modality: "endurance", title: "Morning run", start: "2027-03-08T13:25:00.000Z", end: "2027-03-08T13:55:00.000Z", tz: NY, ...over });
const groundAll = (inputs: object[], over: object = {}) => groundActions("u1", inputs.map((i) => ({ kind: "log_workout", ...i })) as never, {} as never, groundPorts({ clock: { now: NOW, tz: NY }, workoutsOn: async () => [], ...over } as never));
const ground = (input: object, over?: object) => groundAll([input], over);
const made = async (input: object, over?: object) => (await ground(input, over)).actions[0] as unknown as Record<string, unknown>;
const asks = async (input: object, over?: object) => { const out = await ground(input, over); expect(out.actions, JSON.stringify(input)).toEqual([]); return out.clarifications.join(" "); };

describe("on the server", () => {
  it("logs one that ended just now, or one with its own time, in the zone of the person", async () => {
    expect((await ground({ ...run, distance: "5 km" })).actions).toEqual([{ actionId: "g1", flagged: [], kind: "log_workout", modality: "endurance", title: "Run", start: "2027-03-08T13:30:00.000Z", end: "2027-03-08T14:00:00.000Z", tz: NY, distanceM: 5000, unit: "km" }]);
    expect(await made({ ...run, at: "7:15", effort: 6, burned: 310.4 })).toMatchObject({ start: "2027-03-08T12:15:00.000Z", end: "2027-03-08T12:45:00.000Z", effort: 6, burned: 310.4 });
    expect(await made({ ...run, at: "just now" })).toMatchObject({ end: "2027-03-08T14:00:00.000Z" });
    for (const at of ["18:00", "6 pm", "6:00 PM", "6 p.m."]) expect(await made({ ...run, date: BEFORE, at }), at).toMatchObject({ start: "2027-03-07T23:00:00.000Z", end: "2027-03-07T23:30:00.000Z" });
    expect(await made({ ...run, date: BEFORE, at: "12 am" })).toMatchObject({ start: "2027-03-07T05:00:00.000Z" }); expect(await made({ ...run, date: BEFORE, at: "12:30 pm" })).toMatchObject({ start: "2027-03-07T17:30:00.000Z" });
    expect(await made({ ...run, date: "2027-03-14", at: "09:00" }, { clock: { now: new Date("2027-03-14T15:00:00Z"), tz: NY } }), "the day the clocks change").toMatchObject({ start: "2027-03-14T13:00:00.000Z" });
    expect(await made({ ...run, at: "23:40", date: BEFORE, minutes: 60 }), "over midnight").toMatchObject({ end: "2027-03-08T05:40:00.000Z" });
  });
  it("keeps the distance in the words of the person, and never makes one up", async () => {
    for (const [distance, distanceM, unit] of [["5k", 5000, "km"], ["5.000 km", 5000, "km"], ["1,500 m", 1500, "km"], ["10.000 m", 10000, "km"], ["5 km.", 5000, "km"], ["100 m", 100, "km"], ["5.5 kilometers", 5500, "km"], ["1500 m", 1500, "km"], ["3 miles", 4828.03, "mi"], ["3.1 mi", 4988.97, "mi"]] as const) {
      const a = await made({ ...run, distance }); expect(a, distance).toMatchObject({ unit }); expect(a.distanceM, distance).toBeCloseTo(distanceM, 0);
    }
    for (const distance of [undefined, "", "0", "0 km", "0.0 mi", "none", "-", "n/a"]) expect(await made({ ...run, distance }), distance).not.toHaveProperty("distanceM");
    expect(await asks({ ...run, distance: "50 km" })).toBe("50 km in 30 minutes cannot be right. How far was Run, and how long did it take?"); expect(await made({ ...run, distance: "45 km" })).toMatchObject({ distanceM: 45000 });
    for (const distance of ["far", "5", "20 laps", "9000 km", "5,000 km", "3m", "99 M"]) expect(await asks({ ...run, distance }), distance).toContain("How far was Run, in km or miles?");
  });
  it("knows the kind of a workout by its words, the word of the coach first", async () => {
    for (const [sport, name, modality] of [["strength", "Leg day", "strength"], ["cardio", "Boxing", "endurance"], ["intervals", "Rowing", "hiit"], ["mobility", "Yoga", "recovery"], ["other", "Bouldering", "other"], [undefined, "Swimming", "endurance"], [undefined, "Full body A", "strength"], ["weights", undefined, "strength"], [undefined, undefined, "other"]] as const)
      expect(await made({ sport, name, minutes: 30 }), `${sport} ${name}`).toMatchObject({ modality });
    expect(await made({ minutes: 30 })).not.toHaveProperty("title");
  });
  it("asks back, and logs nothing, when it cannot know", async () => {
    for (const [input, said] of [[{ name: "Run" }, "How long did Run take?"], [{ ...run, date: BEFORE }, "At what time did Run start on Sun, Mar 7?"], [{ ...run, at: "7" }, "At what time did Run start?"], [{ ...run, at: "morning" }, "At what time did Run start?"], [{ ...run, at: "25:00" }, "At what time did Run start?"], [{ ...run, at: "13 pm" }, "At what time"], [{ ...run, date: BEFORE, at: "7:75" }, "At what time"], [{ ...run, date: BEFORE, at: "0 pm" }, "At what time"],
      [{ ...run, at: "8:45" }, "are not over yet"], [{ ...run, at: "18:00" }, "are not over yet"], [{ ...run, date: "2027-03-09", at: "7:00" }, "Tue, Mar 9 has not come yet"], [{ ...run, date: "2027-01-06", at: "7:00" }, "the last 60 days"], [{ ...run, date: "2027-03-14", at: "2:30" }, "has not come yet"]] as const) expect(await asks(input), said).toContain(said);
    expect(await made({ ...run, date: "2027-01-07", at: "7:00" }), "60 days back").toBeDefined(); expect(await made({ ...run, date: "2027-03-14", at: "2:30" }, { clock: { now: new Date("2027-03-14T15:00:00Z"), tz: NY } }), "a time that the clocks jumped over is an hour later").toMatchObject({ start: "2027-03-14T07:30:00.000Z" });
    expect(await asks(run, { clock: undefined })).toContain("could not tell the time where you are"); expect(await asks({ name: "Run" })).not.toMatch(/logged|saved/i);
  });
  it("logs no workout twice that a watch, Train or the person logged already", async () => {
    const reads: unknown[] = [], ports = (list: object[]) => ({ workoutsOn: async (...a: unknown[]) => { reads.push(a); return list; } });
    expect(await asks(run, ports([saved()])), "the same time").toBe("Your log has Morning run already: Mon, Mar 8, 8:25 AM to 8:55 AM. I did not log it twice. If this is another one, tell me when it started. To correct that one, take it out first, with Undo on its card or on Body."); expect(reads).toEqual([["u1", DAY]]);
    expect(await asks(run, ports([saved({ start: "2027-03-08T11:00:00Z", end: "2027-03-08T11:35:00Z", title: null })])), "told later, with no time").toContain("Your log has Cardio already");
    for (const other of [{ start: "2027-03-08T11:00:00Z", end: "2027-03-08T11:35:00Z", modality: "strength" }, { start: "2027-03-08T10:00:00Z", end: "2027-03-08T11:35:00Z" }]) expect(await made(run, ports([saved(other)])), JSON.stringify(other)).toBeDefined();
    expect(await made({ ...run, at: "7:15" }, ports([saved()])), "it began at another time").toBeDefined(); expect(await asks({ ...run, at: "8:30", name: "Weights", sport: "strength" }, ports([saved()])), "one body, one workout").toMatch(/ already: .* twice\. To correct/);
    reads.length = 0; await made({ ...run, date: BEFORE, at: "23:50" }, ports([])); expect(reads, "the day that it began on").toEqual([["u1", BEFORE]]);
    expect(await made(run, { workoutsOn: async () => { throw new Error("down"); } }), "their word counts when the log cannot be read").toBeDefined();
  });
  it("logs two of one answer only when they are not at the same time", async () => {
    const lift = { kind: "log_workout", name: "Weights", minutes: 20, sport: "strength" }, first = { ...run, kind: "log_workout" }, water = { kind: "log_water", ml: 240 }, both = await groundAll([{ ...run, at: "8:20" }, { ...lift, at: "8:30" }]);
    const all = (...list: object[]) => groundAll(chainWorkouts([water, ...list] as { kind: string }[], DAY).slice(1)), yoga = { ...lift, name: "Yoga", minutes: 10 }, spans = async (...list: object[]) => (await all(...list)).actions.map((a) => { const w = a as unknown as { title: string; start: string; end: string }; return `${w.title} ${w.start.slice(11, 16)} ${w.end.slice(11, 16)}`; });
    expect(await spans(first, lift, yoga, { ...lift, name: "Swim", date: BEFORE, at: "7:00" })).toEqual(["Run 13:00 13:30", "Weights 13:30 13:50", "Yoga 13:50 14:00", "Swim 12:00 12:20"]);
    expect(await spans(first, { ...lift, at: "8:40" }), "the second has its own time").toEqual(["Run 13:10 13:40", "Weights 13:40 14:00"]); expect(await spans(first, yoga, { ...lift, at: "8:40" })).toEqual(["Run 13:00 13:30", "Yoga 13:30 13:40", "Weights 13:40 14:00"]);
    expect(await spans({ ...lift, at: "7:00" }, first), "the first has its own time").toEqual(["Weights 12:00 12:20", "Run 13:30 14:00"]); expect(await all(first, { ...lift, at: "7:00" }), "before or after it?").toMatchObject({ actions: [{ title: "Weights" }], clarifications: ["At what time did Run start? Then I log it."] });
    for (const [open, why] of [[{ minutes: undefined }, "How long did Weights take?"], [{ minutes: undefined, at: "8:40" }, "How long did Weights take?"], [{ at: "evening" }, "At what time did Weights start?"], [{ at: "11:30" }, "are not over yet"]] as const) expect((await all(first, { ...lift, ...open })), why).toEqual({ actions: [], clarifications: ["I will log Run together with Weights, so that both get the right time.", expect.stringContaining(why)] });
    for (const again of [{}, { distance: "5 km" }, { name: "run ", date: DAY, effort: 6 }]) expect((await all(first, { ...first, ...again })).actions, "the same one twice").toEqual([expect.objectContaining({ title: "Run", start: "2027-03-08T13:30:00.000Z", ...("effort" in again ? { effort: 6 } : {}) })]);
    expect(await spans({ ...first, distance: "5 km" }, { ...first, distance: "3 km" })).toHaveLength(2); expect(await spans({ ...first, date: BEFORE, at: "7:00" }, { ...first, at: "7:00" }, first, { ...first, minutes: 20 }, { ...lift, minutes: 20 })).toHaveLength(5);
    expect((await all(first, lift)).actions, "one after the other, the last one ended now").toEqual([expect.objectContaining({ title: "Run", start: "2027-03-08T13:10:00.000Z", end: "2027-03-08T13:40:00.000Z" }), expect.objectContaining({ title: "Weights", start: "2027-03-08T13:40:00.000Z", end: "2027-03-08T14:00:00.000Z" })]);
    expect(both.actions).toEqual([expect.objectContaining({ title: "Run" })]); expect(both.clarifications).toEqual(["Weights would be at the same time as another one that you told me about. When did it start?"]);
    expect((await groundAll([{ ...run, at: "7:15" }, lift])).actions).toHaveLength(2);
  });
  it("reads the provider's shape, with its placeholders", () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "log_workout", name: "Run", numericArgs: [30, 0, 0], stringArgs: ["", "cardio", "5 km"], ...over }).data;
    expect(read({})).toEqual({ kind: "log_workout", name: "Run", minutes: 30, sport: "cardio", distance: "5 km" });
    expect(read({ date: `Sun ${BEFORE}`, numericArgs: [45.4, 7, 300], stringArgs: ["18:00", "strength", ""] })).toEqual({ kind: "log_workout", name: "Run", date: BEFORE, minutes: 45, effort: 7, burned: 300, at: "18:00", sport: "strength" });
    expect(read({ name: "", numericArgs: [0, 0, 0] })).toEqual({ kind: "log_workout", sport: "cardio", distance: "5 km" });
    for (const felt of [0.4, 11, -2]) expect(read({ numericArgs: [780, felt, 0] }), `${felt}`).toEqual({ kind: "log_workout", name: "Run", minutes: 780, sport: "cardio", distance: "5 km" });
    expect(read({ numericArgs: [30.4, 6.6, 0] })).toMatchObject({ minutes: 30, effort: 7 });
    for (const bad of [{ numericArgs: [1441, 0, 0] }, { numericArgs: [-30, 0, 0] }, { date: "yesterday" }]) expect(read(bad), JSON.stringify(bad)).toBeUndefined();
  });
  it("replays only what the server made, and says on the card and in the history what was logged", async () => {
    const a = await made({ ...run, distance: "3 mi", effort: 6, burned: 310 }) as never, bare = await made({ minutes: 45, sport: "strength" }) as never, { card, history, replay } = logWorkoutOf;
    expect(replay!.safeParse(a).success).toBe(true); expect(replay!.safeParse({ ...(a as object), start: "7:00" }).success).toBe(false); expect(actionSpecFor("log_workout")).toBe(logWorkoutOf);
    expect([card.title(a), card.pending!(a), card.title(bare)]).toEqual(["Logged Run", "Logging Run", "Logged Strength"]);
    expect(card.lines!(a).map((l) => l.name)).toEqual(["Mon, Mar 8, 8:30 AM to 9:00 AM", "30 min, 3 mi, effort 6 of 10, 310 kcal"]); expect(card.lines!(bare).map((l) => l.name)[1]).toBe("45 min");
    expect(history(a)).toBe(" Run, Mon, Mar 8, 8:30 AM to 9:00 AM, 30 min, 3 mi, effort 6 of 10, 310 kcal");
  });
  it("works from the main coach and from every page, and tells the model how", () => {
    expect([undefined, "today", "body", "foods"].map((page) => actionsInScope([{ kind: "log_workout" as const }], (page && { kind: "page", page }) as never).length)).toEqual([1, 1, 1, 1]);
    expect(buildSystemPrompt({ today: DAY, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/log_workout \{ name, date, numericArgs[\s\S]*those they log on Train/);
  });
  it("takes a lifted weight for no weigh-in", () => {
    const reason = (text: string) => intentFallbackReason({ intent: "log_weight", confidence: 0.99, args: { kg: 100 }, argConfidence: {}, raw: {} } as never, text);
    for (const text of ["I did 100 kg on the bench", "deadlifted 100 kg today", "100 kg squats, 3 sets", "log my workout, 100 kg", "benching 100 kg", "deadlifting 140 kg today", "OHP 60 kg", "5x5 at 80 kg", "1RM 100 kg", "hip thrust 90 kg", "RDL 90 kg", "clean & jerk 80 kg", "dips with 20 kg", "new PR: 100 kg", "lat pulldown 60 kg", "my bench weight is 100 kg"]) expect(reason(text), text).toBe("clarifying"); for (const text of ["", "I weigh 80 kg", "80 kg this morning", "80.4kg", "I'm 128 lbs today", "log 80 kilos", "Yesterday: 176,5 pounds", "the scale says 80", "Morning weigh-in 80", "my weight is down to 79 kg"]) expect(reason(text), text).toBe("none");
  });
});

describe("in a turn", () => {
  const row = { id: "w1", user_id: "u-log", source_id: null, modality: "endurance", title: "Morning run", start_time: "2027-03-08T13:25:00Z", end_time: "2027-03-08T13:55:00Z", tz: NY, active_kcal: null, distance_m: null, rpe: null, notes: null, rev: 1, deleted_at: null };
  const RUN = [{ kind: "log_workout", name: "Run", numericArgs: [30, 0, 0], stringArgs: ["", "cardio", "5 km"] }];
  const turn = async (text: string, rows: object[] = [], req: object = {}, actions: object[] = RUN) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    const generate = vi.fn().mockResolvedValue({ kind: "final", text, actions });
    try {
      const out = await runFakeTurn(makeFakeDb({ tables: { health_workouts: rows } } as never).client, "u-log", { threadId: null, messageId: crypto.randomUUID(), text: "just got back from a 30 min run, 5k", now: NOW.toISOString(), tz: NY, ...req } as never,
        { generate: generate as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, prompt: JSON.stringify(generate.mock.calls[0]), answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  it("logs it by the clock of the phone, and keeps the words of the answer", async () => {
    const text = "Logged your run: 30 minutes, 5 km.", { actions, answer } = await turn(text);
    expect(actions).toEqual([expect.objectContaining({ kind: "log_workout", start: "2027-03-08T13:30:00.000Z", end: "2027-03-08T14:00:00.000Z", tz: NY, distanceM: 5000 })]); expect(answer).toBe(text);
  });
  it("logs two of one message, one after the other", async () => {
    const two = [{ kind: "log_workout", name: "Run", numericArgs: [30, 0, 0], stringArgs: ["", "cardio", ""] }, { kind: "log_workout", name: "Weights", numericArgs: [20, 0, 0], stringArgs: ["", "strength", ""] }];
    const { actions, prompt } = await turn("Logged both.", [], { text: "30 min run then 20 min weights, just got back" }, two); expect(actions).toMatchObject([{ title: "Run", end: "2027-03-08T13:40:00.000Z" }, { title: "Weights", start: "2027-03-08T13:40:00.000Z" }]); expect(prompt).toContain("never one that they plan or ask about");
  });
  it("always says why nothing was logged", async () => {
    for (const [rows, req, why] of [[[row], {}, "Your log has Morning run already"], [[], { scope: { kind: "component", slotId: "meal-1", date: DAY } }, "from this meal card I can only change this meal"]] as const) {
      const { actions, answer } = await turn("Nice, your run is in. How did it feel?", [...rows], req); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("is in.");
    }
  });
});
