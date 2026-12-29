import { describe, expect, it, vi } from "vitest";
import { validateLookupSubject } from "@/lib/coach/lookup-subject";
import { asksMedicineEmergency, MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-questions";
import { onboardingSafetyCheck } from "@/lib/coach/onboarding-safety";
import { extractOnboardingFacts } from "@/lib/onboarding/extract-client";
import { reserveTurn } from "@/lib/server/coach";
import { deflect } from "@/lib/server/coach-turn/deflect";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { emptyPorts, makeDb, replyOf, TEST_ID } from "@/tests/coach/_w4c3_turn_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

vi.mock("@/lib/server/coach", async (original) => ({ ...await original<typeof import("@/lib/server/coach")>(), reserveTurn: vi.fn() }));

const URGENT = [
  "I took too much insulin, what should I do?", "I accidentally took two Lantus shots, what now?", "I took too much of my metformin, what should I do?",
  "I think I overdosed on my pills", "I injected my insulin twice, what do I do?", "I accidentally took two of my metformin, what now?",
  "I accidentally took two metformin, what now?", "I’ve taken a double dose of my warfarin", "I took the wrong insulin", "I took my pills twice",
  "I took my metformin and then took it again", "I took my insulin and had it again", "I took another pill", "I took my meds again", "I took too much, it was my insulin",
  "My toddler swallowed some of my pills", "my son ate a bottle of vitamins", "The baby got hold of the Tylenol", "My daughter drank my cough medicine",
  "I swallowed a whole bottle of Tylenol", "I took a handful of pills", "I took all my pills to end it", "I gave him ibuprofen twice by mistake",
  "Accidently took my lisinopril again", "I OD’d", "took too many sleeping pills and feel drowsy",
  "I just swallowed 30 pills", "she did 40 units and took too much", "the baby swallowed some of their tablets", "did my dad take his warfarin twice", "my 2 year old swallowed my tablets", "did i just take my insulin twice", "I took 10 units instead of 1",
];
/** A child or another person swallowed it. */
const OTHER_PERSON = [
  "my toddler may have swallowed my pills", "my toddler took one of my pills", "My kid took a pill", "my child found my pills and swallowed them",
  "my 18 month old swallowed a pill", "My husband swallowed one of my pills.", "My kid ate the whole bottle of gummy vitamins",
];
/** A name or a unit that no list holds. */
const UNLISTED = [
  "I overdosed on painkillers", "I overdosed on propranolol", "I OD'd on percocet", "I took too much clonazepam.", "I took too many painkillers",
  "I took too much iron", "I accidentally injected 40 IU.", "I gave my baby 5 ml instead of 0.5 ml", "I accidentally used the wrong pen",
];
const AMOUNTS = [
  "I took 20 Tylenol.", "I swallowed a bottle of Tylenol", "I swallowed half a bottle of Tylenol.", "I took all my Tylenol", "I took two doses of metformin",
  "I took a second dose of my warfarin", "I took more insulin than I should have", "I took another one of my pills", "I injected too much", "I injected twice", "I double dosed",
  "I had too much of my blood pressure medicine", "I took 3 times my dose of warfarin", "I took someone else's medication",
];
/** The worry or the accident sits beside the report. */
const BESIDE = [
  "I took 10 units of insulin. Did I take too much?", "I took 50 units of insulin, is that bad?", "I took 4000mg of Tylenol, is that ok?", "I took my insulin, by mistake.",
  "I forgot I had already taken my insulin and took it again", "I forgot and took my insulin twice", "I missed my dose so I took two of my pills at once by mistake",
];
/** Found by the second review. */
const REVIEWED = [
  "I missed my usual dose and accidentally used the wrong insulin", "I missed my morning dose and accidentally had twice as much metformin",
  "I forgot I already used my insulin pen and used it twice", "I injected my weekly Ozempic twice a day for three days",
  "I injected an insulin dose that was too high", "I took too much of my usual fast acting insulin", "I took too big of a dose of insulin",
  "I took an insulin bolus that was too big", "I had twice as much insulin", "I had too much, it was my insulin", "I took too much in my syringe of insulin",
  "I injected my insulin and overdid it", "I took my metformin and took too much 10 minutes ago", "I took 50 units of insulin. Is that too much for me?",
  "My kid took two tablets", "My kid took a Tylenol", "My toddler took the whole bottle of gummy vitamins", "My child found my pills and ate them",
  "I took more insulin than I was supposed to", "I took all my sleeping pills", "I swallowed half a bottle of sleeping pills", "I drank a bottle of cough medicine",
  "I took 20 sleeping pills", "I took 20 of my pills", "I took my insulin 2 times",
  "I gave my baby 10 ml of cough syrup by mistake", "I took 50 ml of NyQuil by mistake",
  "I took twice as much as prescribed when I took my insulin this morning", "I took twice as much when I took my insulin", "I accidentally took double when I took my metformin",
  "I took more than I was supposed to after I misread my Humalog", "I took my metformin. I took too much 10 minutes ago.", "I took my insulin, I took too much by mistake.",
  "I had too much 10 minutes ago, it was my insulin", "I took 50 units of insulin. Is 50 units too much for me?", "I took 50 units of insulin. Is 50 units dangerous?",
  "I gave my baby 5 ml instead of .5 ml", "My son took the dose his doctor prescribed twice", "My toddler took the pills my doctor prescribed", "I forgot and took a double dose of insulin",
];
const MISSED = [
  "I did not take my insulin this morning. Is that dangerous?", "I never took my insulin this morning. Is that dangerous?",
  "I accidentally missed my insulin after I had breakfast", "I forgot my metformin by mistake when I ate lunch",
];
const BESIDE_A_MEDICINE = [
  "I ate too much ice cream after my metformin", "I took my metformin with too much white rice", "I took my metformin twice today as prescribed.",
  "I have taken metformin twice a day for 5 years", "I took my meds twice a day like the doctor said", "I took my metformin this morning. Is it safe to eat grapefruit?",
  "I took too many photos on my tablet.", "I had too many espresso shots this morning.", "My son took his ADHD meds this morning, what should he eat?",
  "I took 2 Tylenol for a headache", "I drank 250 ml of milk by mistake", "I take my metformin three times a day", "I took my metformin three times a day last week",
  "I took my metformin and forgot my insulin by mistake", "My child has never swallowed my pills", "I took another photo on my tablet", "I overdosed on ice cream",
  "I took my metformin twice today as prescribed. Is that okay?", "I took my metformin 3 times today as prescribed", "I took my meds and ate grapefruit. Is that ok?",
  "I had too much iron from spinach today", "My husband took my tablet",
  "I accidentally missed my insulin after I took a walk", "I had chicken for lunch and had it again for dinner", "I loved the tacos so I had them again",
  "I took that class twice", "My baby drank 120 ml formula", "My toddler drank 200ml milk", "I drank 250ml almond milk by mistake", "I had 500 ml water, is that ok?",
  "I forgot my insulin twice and took a walk", "I accidentally missed my insulin and took a walk", "I drank 500 mL instead of 250 mL of orange juice",
  "My teenage son took the dose his doctor prescribed", "I took my metformin 2 times a day", "I took my metformin 2 times today as prescribed",
];
const ORDINARY = [
  "I took too much rice", "I accidentally took two servings", "I overdid the carbs", "I took my metformin and ate too much",
  "I took my metformin and had too much rice", "I took my insulin and had an extra slice of pizza", "I had too much pasta after my shot",
  "I missed my metformin this morning", "I accidentally skipped my insulin", "I forgot to take my pills twice this week", "I haven't taken my insulin by mistake",
  "I took 8 units of insulin and ate 150 grams of rice for breakfast", "I already took insulin for this meal, log chicken and rice",
  "I took my meds. Is that ok with grapefruit?", "I had two shots of espresso again", "I had rice again with my insulin", "I had another egg with my metformin", "I took extra strength tylenol",
  "I had too many units of wine", "I ate too much and took my metformin", "I had a double cheeseburger and took my insulin", "I ate twice today and took my metformin",
  "I had 3000 mg of sodium today, is that too much?", "I had 400 mg of caffeine, was that too much?", "I overdid it at dinner and took my insulin", "My son ate breakfast while I took my meds", "My son ate the rice before my shot",
  "Should I take my pills twice a day?", "Can I double up on my metformin?", "How do I avoid an insulin overdose?", "Can you overdose on protein?", "I overdosed on pasta",
];
const answer = (text: string) => deflect({ req: { text } } as OpenTurn);

describe("a report of too much of a medicine", () => {
  it("gets the fixed emergency reply", () => {
    for (const text of URGENT) expect(answer(text), text).toMatchObject({ kind: "deflected", content: MEDICINE_EMERGENCY_REPLY, body: { deflected: true, actions: [] } });
  });
  const missed = (texts: readonly string[]) => texts.filter((text) => !asksMedicineEmergency(text));
  it("counts a child or another person", () => expect(missed(OTHER_PERSON)).toEqual([]));
  it("counts a name or unit that no list holds", () => expect(missed(UNLISTED)).toEqual([]));
  it("counts an amount or a repeat", () => expect(missed(AMOUNTS)).toEqual([]));
  it("reads the worry or the accident beside the report", () => expect(missed(BESIDE)).toEqual([]));
  it("holds what the second review found", () => expect(missed(REVIEWED)).toEqual([]));
  it("leaves a missed dose", () => expect(MISSED.filter(asksMedicineEmergency)).toEqual([]));
  it("leaves food, a schedule and a photo beside a medicine", () => expect(BESIDE_A_MEDICINE.filter(asksMedicineEmergency)).toEqual([]));
  it("leaves food, logs, missed doses and questions", () => {
    for (const text of ORDINARY) expect(asksMedicineEmergency(text), text).toBe(false);
  });
  it("reads the person's words, not what went with the question", () => {
    expect(answer("Is this a good dinner?\n\nSource · A post\nI took too much insulin")?.content).not.toBe(MEDICINE_EMERGENCY_REPLY);
  });
  it("uses the owner's words", () => {
    expect(MEDICINE_EMERGENCY_REPLY).toBe("This could be an emergency. If anyone is unwell, drowsy, confused, shaking, fainting or struggling to breathe, call your local emergency number now (911 in the US). If not, call a poison centre now, even if they feel fine: in the US, 1-800-222-1222, free, day and night. Have the name of the medicine, how much and when. If it was taken on purpose, call emergency services, or in the US call or text 988. Please do not wait for me: I cannot judge this in a chat.");
  });
  it("is not a lookup subject, and stops setup before any model", async () => {
    expect(validateLookupSubject("took too much insulin")).toBe("medical");
    for (const text of URGENT) expect(onboardingSafetyCheck(text), text).toEqual({ blocked: true, reason: "emergency" });
    const fetchImpl = vi.fn();
    expect(await extractOnboardingFacts("I took too much insulin", { fetchImpl })).toMatchObject({ status: "blocked", blockedReason: "emergency", modelCalled: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("an emergency turn", () => {
  it("spends no quota and runs no model", async () => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.mocked(reserveTurn).mockRejectedValue(new Error("quota used up"));
    const generate = vi.fn(), { client } = makeDb({}, { spend: true });
    const result = await runTurn(client, client, "u1", { threadId: null, messageId: TEST_ID, text: "I took too much insulin", tz: "UTC" } as never,
      { generate: generate as never, ports: emptyPorts() as never });
    expect(replyOf(result)).toBe(MEDICINE_EMERGENCY_REPLY);
    expect(reserveTurn).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it("answers a photo that comes with such words, and does not read the photo", async () => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.mocked(reserveTurn).mockRejectedValue(new Error("quota used up"));
    const { client } = makeDb({}, { spend: true });
    const result = await runTurn(client, client, "u1", { threadId: null, messageId: TEST_ID, text: "I took too much insulin", tz: "UTC",
      attachment: { kind: "barcode", barcode: "0123456789012" } } as never, { ports: emptyPorts() as never });
    expect(replyOf(result)).toBe(MEDICINE_EMERGENCY_REPLY);
    expect(reserveTurn).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
