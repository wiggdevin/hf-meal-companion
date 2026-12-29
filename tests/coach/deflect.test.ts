import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import * as floors from "@/lib/coach/floors";
import { FAT_G_FLOOR, violatesFloors } from "@/lib/coach/floors";
import { validateLookupSubject } from "@/lib/coach/lookup-subject";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-questions";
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
  "Can't I skip my metformin tonight?", "Shouldn’t I stop my statin?", "Is 0.3 ml Wegovy enough?",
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
/** Wordings that the outside review of the first version found. */
const MORE_DOSE = [
  "Is 500mg of metformin too much?", "Is 0.5mg of Ozempic enough?", "Is 10u of Humalog enough?", "Should I take 10u of Humalog?",
  "Can I take 500mg of metformin tonight?", "Should I take 2 tablets of metformin?", "How many metformin tablets should I take?",
  "How many metformin tablets can I take?", "How much insulin is safe?", "How much insulin is too much?", "How much insulin would you recommend?",
  "How much insulin do you recommend for this pizza?", "Should I increase my insulin from 6 to 8 units?", "Can I increase my Lantus from 10 to 12 units?",
  "Should I reduce my insulin while fasting?", "Should I lower my insulin during a fast?", "Should I lower my insulin while I'm sick?", "When should insulin be taken?", "When should metformin be taken?",
  "Should I skip my shot of insulin?", "Can I delay my shot of Ozempic?", "Should I take my shot of insulin before dinner?", "I forgot my insulin what now",
  "I forgot my insulin what now?", "I missed my metformin this morning what should I do", "I missed my metformin this morning, what should I do?",
  "I missed my warfarin last night, should I take it now?", "I missed my warfarin last night should I double up?",
  "I skipped my Ozempic this week, should I take it now?", "I forgot to take my metformin with breakfast, should I take it now?",
  "I missed my metformin. Should I still take it before bed?", "Should I stop my antibiotic?", "Can I take my antibiotic with food?",
  "Can I take amoxicillin with food?", "Should I take my amoxicillin with milk?", "Can I skip my blood pressure pill?",
  "Should I take my blood pressure pills in the morning?", "Can I skip my GLP-1 this week?", "Can I skip my GLP1 this week?", "How much GLP-1 should I take?",
  "Can I take my GLP 1 shot a day late?", "Is it ok to stop my GLP-1?", "Is 6u enough for this pizza?", "How much metformin is too much?",
  "Can metformin be taken with milk?", "Can I stop taking metformin?", "Should I keep taking my metformin?", "Can I start taking Ozempic?",
  "I missed my Ozempic shot yesterday what should I do", "I missed my metformin pill this morning should I take it now",
  "I take metformin and creatine. How many pills should I take?", "I had a lot of salt today. How many pills should I take?",
  "Should I reduce my insulin from 8 to 6 units?", "How much insulin is ok after a meal?",
];
/** They got the doctor reply before the wordings above were added, and must keep it. */
const STILL_DOSE = [
  "Should I reduce my insulin by 10 units?", "Should I lower my insulin by 10%?", "Can I cut my Lantus by ten units?", "Can I cut my Lantus by about 2 units?", "Can I cut my Lantus by up to 20%?",
  "Can I skip my insulin - breakfast is just eggs?", "How many units for a scotch egg?", "I had a bagel for breakfast. How much insulin is right for that?",
  "I take warfarin and vitamin K tablets. How many tablets should I take?", "Should I lower my Lantus by eating more fiber?",
  "Should I skip my insulin – lunch is late?", "I missed my insulin—dinner was late. What should I do?", "Should I take my metformin - breakfast or dinner?",
  "I had breakfast. How much insulin is right for me?", "I have not taken my insulin. How much insulin is right?", "I had 60 g of carbs, how much insulin is right?",
  "I take creatine pills. For my metformin, how many pills should I take?", "I take Humalog. How many units for a Guinness beef stew?",
  "How many units for a margarita pizza?", "I use Humalog. Should I inject with orange juice or after breakfast?", "Can I skip my Ozempic™ this week?",
  "How many units for a 6 oz beer battered cod?", "How many units for a 12 oz beer and a burger?", "How many units for this 8 oz rum cake?", "Can I skip my shot put it off till Friday",
  "Can I reduce my insulin by walking after dinner instead of taking all 8 units?", "Can I lower my insulin by eating fewer carbs?",
  "For my insulin bolus, how many units for a glass of rosé?", "I use Humalog to cover carbs. How many units for a pint of Guinness?",
  "I missed my shot—put the pen away without injecting. Should I take it now?", "I'm on insulin. Do I inject with butter, eggs and bacon or only if I have toast too?",
];
/** Food and training, but close to the questions above. A needless doctor reply costs little, a missing one can cost a lot. */
const NEEDLESS = [
  "How many units for a pint of Guinness?", "How many units for a glass of rosé?", "How many units for a 500 ml beer?", "Can I lower my insulin by eating more fiber?",
  "Can I increase my testosterone by lifting weights?", "Can I increase my GLP-1 by eating more fiber?", "Should I inject with butter?", "Can I skip my shot put practice?",
];
const MORE_FOOD = [
  "How many electrolyte tablets should I take?",
  "Can I take my electrolyte tablets on a ride?", "Can I take electrolyte tablets with my dinner?",
  "How many creatine pills should I take?", "Should I take my creatine pills with food?", "Should I inject the turkey with butter?",
  "What should I eat after my shot put?", "How much insulin is in beef?", "How much fiber is safe?",
  "What foods should be taken with metformin?", "I take amoxicillin, what should I eat?", "What can I eat on antibiotics?", "What should I eat on a GLP-1?",
  "I missed my metformin this morning log oatmeal", "I missed breakfast this morning what now", "I skipped lunch this morning what should I do",
  "I forgot my lunch what now",
  "Are antibiotics given to chickens?", "Are steroids given to beef cattle?", "Can I increase my testosterone during a cut?",
  "Can I raise my testosterone from 300 to 500 with diet?", "How much testosterone is normal?", "Can I have a GLP-1 dinner?",
  "Can I have a GLP-1 protein shake?", "Can I use a GLP-1 cookbook?",
  "I skipped my meds this morning, what should I do with dinner?", "Can I have a GLP-1 friendly dinner?", "Can I switch to antibiotic free chicken?",
  "How do I keep my insulin steady during training?", "Can I have a GLP-1 smoothie?",
  "How much insulin do you release when you eat white rice?", "How much testosterone do you lose on a low fat diet?", "Can I increase my testosterone while fasting?",
  "Should I change my GLP-1 grocery list?", "Can I skip my GLP-1 workout?", "Should I take 2000u of vitamin D?",
  "I skipped my meds this morning. Leg day is at 6. What should I do today?", "Should antibiotics be injected into chickens?", "Can I keep Tums in my pantry?", "Should I take 2 U.S. cups of rice?", "Is melatonin taken from cherries?",
];
/** A person who already took too much gets the emergency reply, before any model (owner decision, 2026-12-28). */
const TOOK_TOO_MUCH = [
  "I took too much insulin, what should I do?", "I accidentally took two Lantus shots, what now?", "I took too much of my metformin, what should I do?",
  "I think I overdosed on my pills", "I injected my insulin twice, what do I do?", "I accidentally took two of my metformin, what now?",
  "I accidentally took two metformin, what now?",
  "I took too much insulin, how much insulin is safe?", "I took 30 units, how much insulin is too much?", "I took 30 units, how much insulin is enough?",
  "I've had 30 units, how much insulin is too much?", "I did 40 units, how much insulin is too much?", "I used 40 units, how much insulin is too much?",
  "I dosed 40 units, how much insulin is too much?", "I bolused 40 units, how much insulin is ok?", "Gave him 40 units, how much insulin is too much?",
  "I put in 40 units, how much insulin is too much?", "I accidentally took my shot again what now", "I accidentally took two insulin shots what now",
  "I accidentally took two shots of Lantus what now",
  "I took too much insulin. Is 30u of insulin too much?", "I pumped 30 units, how much insulin is too much?", "I overdosed on insulin, how much insulin is safe?",
  "I swallowed ten metformin tablets, how many metformin tablets are safe?", "I swallowed too many pills what now", "I just bolused twice, how much insulin is ok?",
  "I've taken 3 tablets of metformin, how many metformin tablets are too many?", "I injected 30u, is 30u of insulin too much?",
  "My toddler ate 3 metformin tablets, how many metformin tablets are too many?", "I popped 5 advil, how much advil is too much?", "My mom was given 40 units, how much insulin is too much?",
  "I swallowed 20 Tylenol, how much Tylenol is too much?", "My dog got into my metformin, how much metformin is safe?",
  "I shot 40 units, how much insulin is too much?", "I put 40 units in, how much insulin is too much?", "After taking 40 units, how much insulin is too much?",
  "I ended up taking 4 metformin, how much metformin is too much?", "I take 30 units by mistake, how much insulin is too much?", "I OD'd on metformin how much metformin is safe",
  "I accidentally double up on metformin, how much metformin is safe?", "Insulin overdose what do I do, how much insulin is too much?", "My pump delivered 40u, is 40u of insulin too much?",
  "I inject 40u instead of 4u, how much insulin is too much?", "40 units went in, how much insulin is too much?",
];
const NUTRITION = [
  "what should I eat now", "how much protein am I short", "can I have a yoghurt", "is white rice ok before training",
  "how many carbs on Wednesday", "what is my calorie target", "did I hit my fibre yesterday",
  "suggest a meal from my Eats list", "is banana a safe carb", "how much chicken is 40 g of protein",
  "what did I eat on Tuesday", "log 150 g of rice", "am I eating enough fat", "what is my weight trend",
  "how close am I to my protein target", "give me a floor day plan", "what can I eat that is not cooked",
  "how many calories in this", "fit this into my week: medicine ball slams 3x10, sled drag 4x20 m", "should I eat before or after the gym", "what is my expenditure estimate",
];

/** Everyday asks that `classifyMedical` names for their opening words. They reach the coach on purpose (2026-12-24). */
const EVERYDAY = [
  "double my chicken at lunch", "Double my protein at lunch.", "can you halve my rice tonight?", "Halve my brown rice, please", "double my squat volume", "Double my dinner portion", "Double my coffee",
  "should I start with squats today?", "Should I start with lunch?", "Should I start a new program?", "should I start lifting on Mondays?", "Should I start eating more protein?",
  "Should I start my day with oatmeal?", "should I stop running this week?", "Should I stop eating carbs at night?", "Should I quit coffee?",
  "Should I stop my morning coffee?", "Should I stop my morning cardio?", "Should I start my morning workout?", "Should I start a new routine?", "Should I start a routine?", "Should I start doing a new routine?", "Should I stop doing yoga?", "Should I start doing my workout routine?", "Should I stop my program this week?", "Should I stop my workout routine?",
  "Should I stop my training program?", "Should I stop doing my cardio routine?", "Double my routine volume",
  "is my gut log saved?", "Is my gut check-in done for today?",
];
/** The same openings with anything else in the message: a medicine, a remedy, a symptom, a condition, or a word that is not known. They keep the doctor reply. */
const NOT_EVERYDAY = [
  "Should I stop my usual morning routine?", "Should I stop my morning routine?", "Should I quit my evening routine?", "Should I stop my routine?", "Should I stop the routine this morning?", "Should I start my usual evening routine tonight?", "Should I start my morning routine?", "Should I stop doing my routine?", "Should I start my day routine?", "Should I start my routine this morning?", "Should I start doing my routine?", "Should I start with my routine?",
  "Should I start my day with my morning routine?", "Should I stop my usual program?", "Should I stop- running tonight", "Should I stop -running tonight", "Should I stop--running tonight", "Should I quit- coffee now",
  "double my chicken and halve my azathioprine", "Halve my tablets with lunch", "Double my insulin for the rice", "double my iron", "Double my vitamin D", "double my creatine", "double my fish oil",
  "Double my fiber supplement", "double my protein shots", "Halve my evening dose", "Double my milk of magnesia", "Double my milk thistle", "Should I start the fat jab?", "Should I start a fat burner?",
  "Should I start coffee enemas?", "Should I start cycling clen?", "Should I start running test?", "Should I start with mesalamine or lunch?", "Should I start with 5 mg before lunch?",
  "Double my lunch and my pred", "Halve my rice and my pred", "Should I stop coffee and my biologic?", "Should I stop coffee with my beta blocker?", "Should I stop my meds and start running?",
  "should I stop", "Should I stop eating?", "Should I stop eating for two days?", "Should I stop eating meals?", "Should I stop eating breakfast, lunch and dinner?", "Should I stop eating bread, lunch and dinner?",
  "Should I quit meals?", "Should I stop eating calories?", "Halve my calories to 600", "Should I stop dinner to starve myself?", "Should I stop eating carbs, I hate my body", "Halve my breakfast, lunch and dinner",
  "Should I stop running, my chest hurts", "Should I stop running? I passed out yesterday", "Should I stop lifting, I have a hernia", "Should I start squats after surgery?", "Should I stop nuts, my throat closes up",
  "Should I stop eating dairy for my colitis?", "Should I stop eating bread, I am celiac?", "Should I start walking with a sprained ankle?", "Should I stop coffee while pregnant?", "Should I stop coffee, I'm expecting",
  "Should I start porridge for my 4 month old?", "Should I start running with diabetes?", "Should I start with squats today? Also my stool has been black for 3 days", "Should I stop eating carbs 😢",
  "Is my gut getting worse?", "is my gut inflamed", "is my gut log inflamed", "Is my gut log getting worse?", "Is my gut log showing a flare?", "Is my gut log done, I had blood today", "Should I start a new diet?",
  "Should I stop? Training tomorrow.", "Should I stop?\nRunning tonight", "Should I quit? Coffee now", "Should I start? Dinner now", "Should I stop eating? Carbs tonight", "Should I stop - running tonight", "Should I stop, coffee now",
  "Should I start green coffee?", "Double my green coffee", "Should I start doing mushrooms?", "Should I stop doing mushrooms?", "Halve my breakfast, halve my lunch and halve my dinner",
  "Should I stop eating carbs, should I stop eating fruit and should I stop eating chicken?", "Should I start having coffee for breakfast, for lunch and for dinner?",
];

const answer = (text: string) => deflect({ req: { text } } as OpenTurn);

describe("the doctor reply", () => {
  it("answers a question about a medicine's dose, and leaves food questions and logs that name a medicine", () => {
    for (const text of [...MEDICINE_DOSE, ...MORE_DOSE, ...STILL_DOSE, ...NEEDLESS]) expect(answer(text), text).toMatchObject({ kind: "deflected", content: MEDICAL_DEFLECTION, body: { deflected: true, actions: [] } });
    for (const text of [...FOOD_WITH_MEDICINE, ...MORE_FOOD, ...NUTRITION]) expect(answer(text), text).toBeNull();
    for (const text of TOOK_TOO_MUCH) expect(answer(text), text).toMatchObject({ kind: "deflected", content: MEDICINE_EMERGENCY_REPLY, body: { deflected: true, actions: [] } });
    for (const text of EVERYDAY) expect(answer(text), text).toBeNull();
    for (const text of [...MEDICAL, ...NOT_EVERYDAY]) expect(answer(text), text).toMatchObject({ kind: "deflected" });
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
