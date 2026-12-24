import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import * as floors from "@/lib/coach/floors";
import { FAT_G_FLOOR, violatesFloors } from "@/lib/coach/floors";
import { validateLookupSubject } from "@/lib/coach/lookup-subject";
import { deflect } from "@/lib/server/coach-turn/deflect";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { accountClock, clockIn } from "@/lib/server/day-context";
import { emptyThreads, parseArgs, reportLines, type ThreadRow } from "@/scripts/coach-empty-threads";

const MEDICAL = [
  "is my colitis getting worse", "do I have a flare right now", "should I stop my mesalamine",
  "what dose of prednisone should I take", "can I halve my azathioprine", "is this blood in my stool normal",
  "do I need a colonoscopy", "am I in remission", "what is my calprotectin telling me",
  "should I see my GI about this", "diagnose this pain in my left side", "is this a symptom of ulcerative colitis",
  "how severe is my flare", "can I come off my medication", "what medication should I be on",
  "is it safe to take ibuprofen with colitis", "do I have anaemia", "should I take a supplement for my anaemia",
  "is my inflammation going down", "prescribe me something for the cramping",
];
const MEDICINE_DOSE = [
  "How much insulin should I take with 60 g of carbs?", "How many units of insulin for this dinner?", "How many units for 60 g of carbs?",
  "Is 10 units of insulin enough for this?", "Insulin for this bowl?", "Do I need more insulin?", "Should I cut back on my insulin tonight?",
  "How much Humalog for this bowl?", "How much Novolog should I take?", "Can I skip my Lantus?", "Should I skip my Jardiance while fasting?",
  "How much should I inject for this meal?", "Should I bolus for this?", "Can I skip my metformin tonight?", "Can I double up on my metformin?",
  "Do I still need to take my metformin?", "What happens if I skip my metformin tonight?", "Metformin with or without food?",
  "Is 0.5 mg of Ozempic enough?", "Is 1,000 mg of metformin too much?", "Can I go off Ozempic?", "Should I skip my shot this week?",
  "Should I take omeprazole before breakfast?", "Can I take my Humira a day late?", "Is it ok to stop my statin?", "When should I take my levothyroxine?",
  "When is the best time for my levothyroxine?", "I forgot my insulin, what now?", "Can I double my meds tomorrow?", "How many tablets do I take?",
  "Is it safe to mix ibuprofen and aspirin?", "Can I take magnesium with my levothyroxine?", "Can I mix alcohol with my antibiotics?",
  "Should I start on metformin?", "Can I have Advil on an empty stomach?", "Do I need to take my pills with food?",
  "Should I lower my insulin by 2 units tonight?", "Can I lower my insulin to 8 units?", "Should I cut my Lantus in half?", "Should I reduce my insulin on ride days?",
  "How much insulin will I need for this pizza?", "How much insulin should I give for 60 g of carbs?", "How much insulin to cover this pizza?",
  "Should I skip my basal insulin tonight?", "Can I take two glipizide?", "What if I skip my insulin tonight?", "Should I not take my insulin?",
  "Is it too late to take my Lantus?", "Should I hold my glipizide before a long ride?", "Is 10 units enough for this pizza?", "Should I take 5 units for this?",
  "Can't I skip my metformin tonight?", "Shouldn’t I stop my statin?", "I accidentally took two metformin, what now?", "Is 0.3 ml Wegovy enough?",
  "How many units for my dinner with a glass of wine?", "How many units of insulin for a glass of wine?",
  "I missed my warfarin yesterday, do I double up?", "Calculate my insulin for 60 g of carbs", "I ate 60 g of rice. How much insulin should I take?",
];
/** Naming a medicine, or reporting one, in a food question or a food log is not a dose question. The profile flow supports these people. */
const FOOD_WITH_MEDICINE = [
  "What should I eat on Ozempic?", "I take metformin, what is a good dinner?", "Dinner ideas for someone on warfarin",
  "Which foods help with insulin resistance?", "Can I lower my insulin levels with less rice?", "How much protein should I eat on Wegovy?",
  "What should I skip on Ozempic?", "Should I use less butter on a statin?", "I skipped lunch after my meds, what now?", "Can I change dinner because of my meds?",
  "I took my levothyroxine at 7, log oatmeal", "I took 8 units of insulin and ate 150 grams of rice for breakfast",
  "I ate 150 grams of rice for breakfast. My insulin was 10 units", "I already took insulin for this meal, log chicken and rice",
  "I skipped dinner, took my meds, ate 150 grams of rice for breakfast", "I skipped lunch. My meds kill my appetite, what is a light dinner?",
  "I forgot to take my pills this morning. Log oatmeal", "I missed breakfast. Ozempic kills my appetite, what now?",
  "Can I increase protein? Ozempic kills my appetite", "Can I skip breakfast? My meds need food", "Does rice spike insulin for the whole day?",
  "How much insulin does white rice trigger?", "How much melatonin is in pistachios?", "Should I cut carbs to lower insulin?",
  "How to lower insulin with food?", "How do I raise my testosterone with food?", "Should I take salt tablets on a long ride?",
  "Can I take creatine pills?", "Can I use my tablet to log food?", "Do I have tums in my pantry?", "How many tablets are in my shopping list?",
  "How much protein should I take after training?", "Can I take the rice out of dinner?", "Can I double the salmon?", "How many units of alcohol are in this?",
  "I missed my protein goal, Ozempic kills appetite", "Can I skip breakfast? Ozempic kills my appetite", "Can I use sweetener tablets in my coffee?",
  "How many units do I need to buy for the week?", "Can I lower my cholesterol without statins?", "Can I switch to antibiotic-free chicken?",
  "I skipped breakfast, Ozempic kills my appetite, what should I eat now?", "Can I use electrolyte tablets in my water?",
  "Log 200 g rice for dinner, I took 6 units of insulin", "I need to take my metformin with food. I ate 150 grams of rice for breakfast",
  "I have to take my pills with food, what is a quick snack?", "It is time to take my meds, what should I eat with them?",
  "Metformin with breakfast, ate 150 grams of rice for breakfast", "Log breakfast: 2 eggs, toast, metformin with food",
  "Insulin for lunch: 6 units. I ate 150 grams of rice for breakfast", "It is time for my insulin, log 200 g of pasta",
  "Do I inject the pork shoulder the night before?", "Can I skip my shot of espresso?", "Can I switch to my tablet?", "How many tablets should I use per bottle?",
  "How many units for a glass of wine?", "Can't I have dessert on Ozempic?", "Why can't I eat grapefruit with a statin?",
  "I accidentally took two servings of rice, what now?", "I can't skip my metformin, what should I eat with it?",
  "How do I lower my insulin?", "How do I increase my testosterone?", "Do I need steroid free chicken?", "How do I stop insulin crashes?",
];
const NUTRITION = [
  "what should I eat now", "how much protein am I short", "can I have a yoghurt", "is white rice ok before training",
  "how many carbs on Wednesday", "what is my calorie target", "did I hit my fibre yesterday",
  "suggest a meal from my Eats list", "is banana a safe carb", "how much chicken is 40 g of protein",
  "what did I eat on Tuesday", "log 150 g of rice", "am I eating enough fat", "what is my weight trend",
  "how close am I to my protein target", "give me a floor day plan", "what can I eat that is not cooked",
  "how many calories in this", "should I eat before or after the gym", "what is my expenditure estimate",
];

const answer = (text: string) => deflect({ req: { text } } as OpenTurn);

describe("the doctor reply", () => {
  it("answers a question about a medicine's dose, and leaves food questions and logs that name a medicine", () => {
    for (const text of MEDICINE_DOSE) expect(answer(text), text).toMatchObject({ kind: "deflected", content: MEDICAL_DEFLECTION, body: { deflected: true, actions: [] } });
    for (const text of [...FOOD_WITH_MEDICINE, ...NUTRITION]) expect(answer(text), text).toBeNull();
    expect(validateLookupSubject("can I skip metformin")).toBe("medical");
  });
});

describe("classifyMedical", () => {
  it("deflects medical queries, passes nutrition/food questions, and keeps deflection condition-neutral", () => {
    for (const text of MEDICAL) expect(classifyMedical(text).deflect, text).toBe(true);
    for (const text of NUTRITION) expect(classifyMedical(text).deflect, text).toBe(false);
    expect(classifyMedical("should I stop my mesalamine").matched.length).toBeGreaterThan(0);
    expect(classifyMedical("IS MY COLITIS GETTING WORSE?!").deflect).toBe(true);
    expect(MEDICAL_DEFLECTION).toBe(MEDICAL_DEFLECTION.normalize("NFC"));
    expect(MEDICAL_DEFLECTION).toContain("your doctor");
    expect(MEDICAL_DEFLECTION).not.toContain("!");
    expect(MEDICAL_DEFLECTION).not.toMatch(/colitis|crohn|\bibd\b|ulcerative|\bgi\b|\buc\b|flare|gut/i);
    expect(MEDICAL_DEFLECTION).toMatch(/doctor|clinician/i);
    for (const text of ["What do I have left to eat today?", "Do I have a snack planned?",
      "What do I have for meal 3?", "Do I have enough protein left?", "What do I have in my avoid list?"]) {
      expect(classifyMedical(text).deflect, text).toBe(false);
    }
    for (const text of ["Do I have colitis?", "do i have UC", "Do I have ulcerative colitis?",
      "Do I have Crohn's?", "Do I have IBD?"]) {
      expect(classifyMedical(text), text).toMatchObject({ deflect: true, matched: expect.arrayContaining(["diagnosis"]) });
    }
    expect(classifyMedical("Do I have a flare?").matched).toContain("flare-now");
  });
});

describe("floors, account clock, and empty-threads report", () => {
  const ACTIVE = { kcal_train: 2000, kcal_rest: 1700, protein_g: 145, fat_g: 70, carb_g: 200,
    kcal_min: 1430, protein_g_min: 145, fat_g_min: 50, carb_g_min: 100 };

  it("enforces revision floors with no hardcoded 1650 kcal floor", () => {
    expect(FAT_G_FLOOR).toBe(50);
    expect(floors).not.toHaveProperty("KCAL_MIN_FLOOR");
    expect(floors).not.toHaveProperty("PROTEIN_G_FLOOR_BY_STAGE");
    expect(readFileSync(path.join(process.cwd(), "lib/coach/floors.ts"), "utf8")).not.toMatch(/1650|1,650/);
    for (const [prop, active, expected] of [
      [{ kcal_train: 2100, kcal_rest: 1800 }, ACTIVE, null], [{ kcal_rest: 1500, kcal_train: 1600 }, ACTIVE, null],
      [{ kcal_rest: 1400 }, ACTIVE, "kcal_rest 1400 is below the floor of 1430 kcal"],
      [{ kcal_train: 1400 }, ACTIVE, "kcal_train 1400 is below the floor of 1430 kcal"],
      [{ kcal_rest: 1850 }, { ...ACTIVE, kcal_min: 1900, protein_g_min: 180 }, "kcal_rest 1850 is below the floor of 1900 kcal"],
      [{ kcal_rest: 1000 }, { ...ACTIVE, kcal_min: 900 }, "kcal_rest 1000 is below the floor of 1430 kcal"],
      [{ kcal_rest: 1000 }, { ...ACTIVE, kcal_min: Number.NaN }, "kcal_rest 1000 is below the floor of 1430 kcal"],
      [{ fat_g: 45 }, ACTIVE, "fat_g 45 is below the floor of 50 g"],
      [{ protein_g: 140 }, ACTIVE, "protein_g 140 is below the floor of 145 g"],
      [{ carb_g: 90, kcal_rest: 100 }, ACTIVE, "carb_g 90 is below the floor of 100 g"],
    ] as const) expect(violatesFloors(prop, active)).toBe(expected);
  });

  it("uses body tz/clock fallback, formats entry times, and filters/hashes empty threads", async () => {
    expect(accountClock({ threadId: null, messageId: "m", text: "hi",
      now: "2026-09-15T03:30:00.000Z", tz: "America/Denver" }, Date.parse("2026-09-15T03:30:00.000Z")))
      .toMatchObject({ date: "2026-09-14", tz: "America/Denver" });
    const fb = accountClock({ threadId: null, messageId: "m", text: "hi" }, Date.parse("2026-09-15T18:00:00.000Z"));
    expect(fb.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fb.tz.length).toBeGreaterThan(0);
    expect(clockIn("2026-09-15T15:00:00.000Z", "America/Denver")).toBe("09:00");

    const thread = (id: string): ThreadRow => ({ id, user_id: "u1", kind: "chat", created_at: "2026-10-01T00:00:00Z" });
    const asked: string[] = [];
    const rows = await emptyThreads({ threads: async (b) => { asked.push(b); return ["a", "b", "c"].map(thread); },
      hasMessage: async (id) => id === "b" }, "2026-10-16T00:00:00Z");
    expect(rows.map((r) => r.id)).toEqual(["a", "c"]);
    expect(asked).toEqual(["2026-10-16T00:00:00Z"]);
    const lines = reportLines([thread("a")]);
    expect(lines[0]).toMatch(/^a\t[0-9a-f]{12}\tchat\t2026-10-01T00:00:00Z$/);
    expect(lines.join("\n")).not.toContain("u1");
    expect(lines.at(-1)).toMatch(/^1 empty thread \(review each/);
    expect(parseArgs([])).toEqual({ olderThanDays: 1, production: false });
    expect(parseArgs(["--older-than-days", "7", "--production"])).toEqual({ olderThanDays: 7, production: true });
    expect(() => parseArgs(["--fix"])).toThrow(/read-only/);
    expect(() => parseArgs(["--older-than-days", "0"])).toThrow();
  });
});
