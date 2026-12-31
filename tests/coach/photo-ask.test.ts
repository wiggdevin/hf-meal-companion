/** The answer that did not pass is not shown, so the app itself says whether a photo helps. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asksForPhoto, photoAnswer } from "@/lib/coach/photo-ask";
import { foodHit, refId } from "./_w4c3_reply_harness";
import { db, finalStep, modelSteps, replyOf, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
stubCoachEnv();
beforeEach(() => { vi.stubEnv("CAPTURE_METHODS", "text,photo"); });
afterEach(() => { vi.unstubAllEnvs(); });
const OATS = "Hey, I'm about to have some overnight oats. Could you log that for me? I'm also not sure how many calories it is, but should I send you a photo of the size or something?";
const YES = "Yes, you can send me a photo", ONE = "keep only one of the two";
const hit = foodHit({ foodRefId: refId(2), name: "Oats, rolled", kcalPer100g: 380, proteinPer100g: 13, carbsPer100g: 60, fatPer100g: 7, allergenTags: [] });
const searchFoods = async (_user: string, query: string) => (/^(?:rolled )?oats/i.test(query) ? [hit] : []);
const LOG = { kind: "log_meal", date: "2026-11-15", slot: "snack", title: "Overnight oats", items: [{ name: "rolled oats", grams: 50 }] };

async function said(text: string, { reply = "Logged overnight oats.", actions = [LOG] as object[], over = {} as object } = {}) {
  let n = 0;
  const account = () => db({ constraint_profiles: [{ avoid_allergens: ["fish"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] });
  const res = await runTurn(account(), account(), "u", { threadId: null, messageId: uid("1"), text, now: "2026-11-15T09:14:00Z", tz: "UTC", showsMemory: true, confirmsLogs: true, ...over }, {
    generate: modelSteps(finalStep(reply, { actions })) as never, ports: { searchFoods: vi.fn(searchFoods) } as never, newId: () => refId(`${(n += 1) % 10}`), now: () => 0,
    replyCheck: { searchFoods, profileRules: async () => null }, verifyReply: (async () => ({ flagged: false })) as never });
  return replyOf(res);
}

describe("a held answer to a message that asks about a photo", () => {
  it("says yes and where, beside the log that waits", async () => {
    const text = await said(OATS);
    expect([text.includes(YES), text.includes(ONE), text.endsWith("Nothing is logged until you tap Confirm.")]).toEqual([true, true, true]);
  });
  it("says yes without a log", async () => {
    const text = await said("What is in overnight oats, and should I send you a photo?", { reply: "Overnight oats are a good choice.", actions: [] });
    expect([text.includes(YES), text.includes(ONE)]).toEqual([true, false]);
  });
  it("says nothing of it where the chat takes no photo, or nobody asked", async () => {
    expect((await said(OATS, { over: { showsMemory: undefined } })).includes(YES)).toBe(false);
    expect((await said("Could you log my overnight oats?")).includes(YES)).toBe(false);
    vi.stubEnv("CAPTURE_METHODS", "text");
    expect((await said(OATS)).includes(YES)).toBe(false);
  });
  it("leaves an answer that passes as it is", async () => {
    expect((await said("I had 50 g of oats. Should I send you a photo?", { reply: "Logged 50 g of oats.", actions: [{ ...LOG, title: "Oats", items: [{ name: "oats", grams: 50 }] }] })).includes(YES)).toBe(false);
  });
});

describe("the question", () => {
  it.each([OATS, "Can I send you a pic of it?", "Do you need a photo?", "Do you want me to take a picture?", "Would a photo help?", "want me to snap a quick photo", "Should I just take a picture of the bowl?", "Could I add a photo?"])(
    "is read in: %s", (text) => expect(asksForPhoto(text)).toBe(true));
  it.each(["Log overnight oats", "Can you show me the photo of my lunch?", "Should I post a photo of it?", "Can I share a picture of my lunch?", "Should I send a photo to my friends?", "Can I see my photos from Friday?", "I sent you a photo",
    "My throat is swelling, should I send you a photo?"])("is not read in: %s", (text) => expect(asksForPhoto(text)).toBe(false));
  it("is answered with no word that hides the line about Confirm", () => { expect(photoAnswer(true)).not.toMatch(/confirm/i); });
});
