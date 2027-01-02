/** Pure tests for one-sentence training plan parsing, defaults, ambiguity, and conservative injury handling. */
import { describe, expect, it } from "vitest";
import { buildProgram, type BuilderContext } from "@/lib/training/program-builder";
import { applyProgramRequest, parseProgramRequest, refineProgramRequest } from "@/lib/training/program-request";

const baseContext = (over: Partial<BuilderContext> = {}): BuilderContext => ({
  today: "2027-03-10",
  sessionsLast28Days: 3,
  activeProgram: null,
  legacyStrength: null,
  schedule: null,
  healthConnected: false,
  ...over,
});

describe("parseProgramRequest", () => {
  it("parses the core typed/dictated strength sentence cleanly", () => {
    const res = parseProgramRequest("I want to build strength 3 times a week, Mon Wed Fri, 30 minutes at home with dumbbells");
    expect(res.goal).toBe("strength");
    expect(res.days).toBe(3);
    expect(res.weekdays).toEqual([0, 2, 4]);
    expect(res.equipment).toBe("dumbbells");
    expect(res.lengthMinutes).toBe(25);
    expect(res.safety.level).toBe("none");
    expect(res.hasConstraints).toBe(true);
    expect(res.notes.some((n) => n.includes("30 min") && n.includes("25 min"))).toBe(true);
  });

  it("handles spoken dictation numbers, compact weekday shorthands, and negated gear", () => {
    const dictated = parseProgramRequest("Build muscle twice a week Tuesday and Thursday for forty five minutes no dumbbells");
    expect(dictated.goal).toBe("muscle");
    expect(dictated.days).toBe(2);
    expect(dictated.weekdays).toEqual([1, 3]);
    expect(dictated.lengthMinutes).toBe(45);
    expect(dictated.equipment).toBe("bodyweight");

    const shorthand = parseProgramRequest("Run and lift MWF half an hour bodyweight");
    expect(shorthand.goal).toBe("hybrid");
    expect(shorthand.days).toBe(3);
    expect(shorthand.weekdays).toEqual([0, 2, 4]);
    expect(shorthand.lengthMinutes).toBe(25);
    expect(shorthand.equipment).toBe("bodyweight");
  });

  it("respects negations for running, beginners, weekdays, and healthy disclaimers", () => {
    const res = parseProgramRequest("No injuries, not a beginner, no running, strength 4 days a week no weekends");
    expect(res.safety.level).toBe("none");
    expect(res.level).toBeUndefined();
    expect(res.goal).toBe("strength");
    expect(res.days).toBe(4);
    expect(res.avoidWeekdays).toEqual([5, 6]);

    const applied = applyProgramRequest("No injuries, strength 4 days a week no weekends", baseContext());
    expect(applied.answers.weekdays).toEqual([0, 1, 3, 4]);
    expect(applied.canAutoReview).toBe(true);
  });

  it("clamps out-of-range counts, durations, and unsupported equipment with honest notes", () => {
    const res = parseProgramRequest("5 days a week, 60 minutes, barbell hypertrophy at the gym");
    expect(res.goal).toBe("muscle");
    expect(res.days).toBe(4);
    expect(res.lengthMinutes).toBe(45);
    expect(res.equipment).toBe("dumbbells");
    expect(res.notes.some((n) => n.includes("2–4 days"))).toBe(true);
    expect(res.notes.some((n) => n.includes("45 min"))).toBe(true);
    expect(res.notes.some((n) => n.includes("barbell"))).toBe(true);
  });

  it("handles ambiguous ranges and count/weekday mismatches cleanly", () => {
    const range = parseProgramRequest("Strength 2-3 days a week, 20 to 30 minutes");
    expect(range.days).toBe(2);
    expect(range.lengthMinutes).toBe(25);
    expect(range.notes.some((n) => n.includes("2–3 days"))).toBe(true);
    expect(range.notes.some((n) => n.includes("20–30 min"))).toBe(true);

    const mismatch = parseProgramRequest("2 days a week on Mon Wed Fri");
    expect(mismatch.days).toBe(2);
    expect(mismatch.weekdays).toEqual([0, 2]);
    expect(mismatch.notes.some((n) => n.includes("Mon, Wed, Fri"))).toBe(true);
  });

  it("does not misread ordinary English words like 'sat at a desk' or 'get back into'", () => {
    const res = parseProgramRequest("I sat at a desk all day and want to get back into strength training");
    expect(res.safety.level).toBe("none");
    expect(res.goal).toBe("strength");
    expect(res.level).toBe("some");
    expect(res.weekdays).toBeUndefined();
    expect(res.requestedSingleDay).toBeUndefined();
  });

  it("holds back conservatively on injuries and never assigns incompatible loaded plans", () => {
    const knee = applyProgramRequest(
      "I want to build strength 3 times a week with dumbbells, my knee hurts when I squat",
      baseContext(),
    );
    expect(knee.parsed.safety.level).toBe("hold");
    expect(knee.parsed.safety.blockedLoadedPlan).toBe(true);
    expect(knee.parsed.safety.areas).toContain("knee");
    expect(knee.canAutoReview).toBe(false);
    expect(knee.answers.goal).toBe("mobility");
    expect(knee.answers.equipment).toBe("bodyweight");
    expect(knee.answers.level).toBe("new");
    expect(knee.answers.lengthMinutes).toBe(25);
    expect(knee.parsed.safety.message).toMatch(/can't diagnose/i);
    expect(knee.parsed.safety.message).not.toMatch(/this plan is safe|guaranteed safe/i);

    const postOp = applyProgramRequest(
      "Recovering from ACL surgery, want a 4 day run and lift program",
      baseContext({ sessionsLast28Days: 10 }),
    );
    expect(postOp.parsed.safety.level).toBe("hold");
    expect(postOp.parsed.safety.blockedLoadedPlan).toBe(true);
    expect(postOp.canAutoReview).toBe(false);
    expect(postOp.answers.goal).toBe("mobility");
    expect(postOp.answers.equipment).toBe("bodyweight");
    expect(postOp.answers.days).toBeLessThanOrEqual(3);
  });

  it("holds even mobility requests on discomfort, including mixed negation",()=>{
    for(const text of ["no knee pain but my back hurts","sore shoulder, gentle mobility","my knee is injured","pregnant","recovering from surgery"]){
      const result=applyProgramRequest(text,baseContext());
      expect(result.parsed.safety.level,text).toBe("hold");
      expect(result.canAutoReview).toBe(false);
    }
    expect(parseProgramRequest("pain-free").safety.level).toBe("none");
  });

  it("holds bodyweight mobility with mild discomfort without diagnosing", () => {
    const res = applyProgramRequest("Gentle mobility twice a week, bodyweight only, sore shoulder", baseContext({ sessionsLast28Days: 12 }));
    expect(res.parsed.safety.level).toBe("hold");
    expect(res.parsed.safety.blockedLoadedPlan).toBe(true);
    expect(res.parsed.safety.areas).toContain("shoulder");
    expect(res.canAutoReview).toBe(false);
    expect(res.answers.goal).toBe("mobility");
    expect(res.answers.equipment).toBe("bodyweight");
    expect(res.answers.level).toBe("new");
  });

  it("falls back to existing builder defaults for missing constraints and builds a valid ProgramDoc", () => {
    const applied = applyProgramRequest("Strength 3x a week Mon Wed Fri 30 minutes at home with dumbbells", baseContext({ sessionsLast28Days: 9 }));
    expect(applied.canAutoReview).toBe(true);
    expect(applied.answers.level).toBe("regular");
    expect(applied.defaulted).toContain("Level (Training regularly)");
    const doc = buildProgram(applied.answers, { today: "2027-03-10", held: null });
    expect(doc.name).toBe("Strength Foundation");
    expect(doc.schedule.count).toBe(3);
    expect(doc.schedule.weekdays).toEqual([0, 2, 4]);
    expect(doc.equipment).toBe("dumbbells");
    expect(doc.minutesPerSession).toBe(25);
  });

  it("returns canAutoReview=false for empty or unconstrained text", () => {
    expect(applyProgramRequest("   ", baseContext()).canAutoReview).toBe(false);
    const vague = applyProgramRequest("Help me get started", baseContext());
    expect(vague.parsed.hasConstraints).toBe(false);
    expect(vague.canAutoReview).toBe(false);
  });

  it("parses time-of-day, hotel/full gym equipment, natural day exceptions, and flexible schedules", () => {
    const morning = parseProgramRequest("Strength 3x a week in the morning, hotel gym, busy Thu and Sun");
    expect(morning.goal).toBe("strength");
    expect(morning.timeOfDay).toBe("morning");
    expect(morning.equipment).toBe("dumbbells");
    expect(morning.avoidWeekdays).toEqual([3, 6]);
    expect(morning.notes.some((n) => /hotel gym/i.test(n))).toBe(true);
    expect(morning.notes.some((n) => /Morning/.test(n))).toBe(true);

    const weekdays = applyProgramRequest("Build muscle weekdays only after work, can't do Tue or Thu, 30 min", baseContext());
    expect(weekdays.parsed.timeOfDay).toBe("evening");
    expect(weekdays.parsed.avoidWeekdays).toEqual([1, 3, 5, 6]);
    expect(weekdays.answers.weekdays?.every((d) => ![1, 3, 5, 6].includes(d))).toBe(true);

    const eod = parseProgramRequest("Strength every other day, flexible schedule, midday");
    expect(eod.days).toBe(3);
    expect(eod.timeOfDay).toBe("midday");
    expect(eod.flexibleSchedule).toBe(true);

    const weekends = applyProgramRequest("Strength weekends only with dumbbells", baseContext());
    expect(weekends.answers.days).toBe(2);
    expect(weekends.answers.weekdays).toEqual([5, 6]);
  });

  it("refines an existing request incrementally without wiping prior constraints, and honors new safety holds", () => {
    const initial = applyProgramRequest("Build muscle 3x a week Mon Wed Fri 45 min with dumbbells", baseContext());
    expect(initial.answers).toMatchObject({ goal: "muscle", days: 3, weekdays: [0, 2, 4], equipment: "dumbbells", lengthMinutes: 45 });

    const bw = refineProgramRequest(initial, "Actually bodyweight only", baseContext());
    expect(bw.answers).toMatchObject({ goal: "muscle", days: 3, weekdays: [0, 2, 4], equipment: "bodyweight", lengthMinutes: 45 });
    expect(bw.canAutoReview).toBe(true);

    const skipWed = refineProgramRequest(bw, "Can't do Wed, mornings", baseContext());
    expect(skipWed.answers.goal).toBe("muscle");
    expect(skipWed.answers.equipment).toBe("bodyweight");
    expect(skipWed.answers.weekdays).not.toContain(2);
    expect(skipWed.parsed.timeOfDay).toBe("morning");

    const held = refineProgramRequest(skipWed, "Actually my knee hurts when I squat", baseContext());
    expect(held.parsed.safety.level).toBe("hold");
    expect(held.canAutoReview).toBe(false);
    expect(held.answers.goal).toBe("mobility");
    expect(held.answers.equipment).toBe("bodyweight");

    // Prior day exclusions stay respected when refining day count + explicit days (auto-filled days never clear exclusions).
    const noTueThu = applyProgramRequest("Strength 3 times a week, no Tuesday or Thursday", baseContext());
    const fourDays = refineProgramRequest(noTueThu, "4 days a week, include Monday and Friday", baseContext());
    expect(fourDays.answers.weekdays).toEqual([0, 2, 4, 5]);
    expect(fourDays.answers.weekdays).not.toContain(1);
    expect(fourDays.answers.weekdays).not.toContain(3);

    // Oxford comma in excluded day list excludes every named day.
    const oxford = parseProgramRequest("Strength 3 days a week, no Monday, Wednesday, or Friday");
    expect(oxford.avoidWeekdays).toEqual([0, 2, 4]);

    // Negated time-of-day is ignored and HH:MM pm/am times parse accurately.
    const noMornings = parseProgramRequest("Only in the evening, no mornings");
    expect(noMornings.timeOfDay).toBe("evening");
    const sevenThirty = parseProgramRequest("Strength 3x a week at 7:30 pm");
    expect(sevenThirty.timeOfDay).toBe("evening");

    // Superseded answers do not linger in `matched`.
    const morningDb = applyProgramRequest("Strength 3x a week mornings with dumbbells", baseContext());
    const eveningBw = refineProgramRequest(morningDb, "evenings, bodyweight only", baseContext());
    expect(eveningBw.parsed.matched).toContain("Evening");
    expect(eveningBw.parsed.matched).not.toContain("Morning");
    expect(eveningBw.parsed.matched).toContain("Bodyweight");
    expect(eveningBw.parsed.matched).not.toContain("Dumbbells");
  });
});
