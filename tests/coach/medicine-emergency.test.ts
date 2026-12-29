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
