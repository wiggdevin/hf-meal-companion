import { describe, expect, it } from "vitest";
import { classify, type CaseCategory } from "@/lib/server/support/classify";
import { templatesFor } from "@/lib/server/support/restricted";

const cases: Record<Exclude<CaseCategory, "restricted">, string[]> = {
  account_access: ["I can't log in on my new phone.", "Sign-in link never arrives", "I forgot my password", "I’m locked out"],
  billing: ["Where can I find my invoice?", "I was charged twice this month", "How much does the membership cost? What is the price?", "Can I get a refund?"],
  cancellation: ["How do I cancel my membership?", "Please stop my subscription", "turn off renewal"],
  technical: ["The app crashes when I open it", "The shopping page won't load", "Blank screen since the update"],
  unknown: ["", "Hello", "I love it!", "How do I cancel a meal?", "The price of eggs is wrong", "This recipe doesn't work for us", "I can't make it work, the app page is blank",
    // Two subjects at once.
    "Cancel my membership, I was charged twice", "The payment page crashes", "I can't log in, the page shows an error",
    // Words nobody listed, and a message too long to have one subject.
    "Cancel my membership, у меня вопрос", `Where is my invoice? ${"Please help. ".repeat(60)}`],
};
describe("classify", () => {
  it.each(Object.entries(cases).flatMap(([category, list]) => list.map((message) => [category, message])))("%s: %s", (category, message) => {
    expect(classify(message)).toEqual({ category, priority: "normal" });
  });

  it.each([
    "Cancel my membership, I have been diagnosed with something", "I was charged twice and my stomach hurts",
    "I can't log in and I need my allergy list", "The app crashes when I enter my weight", "How do I cancel my membership while pregnant?",
    "My invoice is wrong, my lawyer will write to you", "I will open a chargeback for this payment", "Please delete my account",
    "Delete all of my health data", "My daughter was charged for a membership", "Send the invoice to other@example.test",
    "Where is my invoice? Call 555 010 99 88", "I can't log in, my password is hunter2", "Refund card 4242-4242-4242-4242",
    "Cancel my membership, ich habe eine Allergie", "Cancel my subscription, tengo alergias",
  ])("restricted wins over every other subject: %s", (message) => {
    expect(classify(message)).toEqual({ category: "restricted", priority: "normal" });
  });

  const TEMPLATES = { billing: ["any"], account_access: ["any"], cancellation: ["any"], technical: ["any"] };
  /** The words beside three ordinary questions that a template could answer. */
  const beside = (words: string) => [`I was charged twice, ${words}`, `${words}. Where is my invoice?`, `I can't log in, ${words}`, `I was charged twice and ${words}`].map(classify);
  const SENSITIVE = {
    ages: ["my 12-year-old", "my twelve-year-old", "my 12yr old", "my 8yo", "my 8 y/o", "age: 13", "aged 13", "I am 14", "I’m 14", "im 14", "I am still 15",
      "I'm not yet 16", "I am only fourteen", "I am under 16", "I just turned 13", "born in 2014", "thirteen years of age", "a 6-month-old", "she's 9", "who is 15", "I am 14 may I ask why"],
    people: ["my toddler", "my grandson", "my niece", "I am in 7th grade", "my ex"],
    health: ["asthma", "my inhaler", "eczema", "psoriasis", "arthritis", "hypothyroidism", "hypertension", "anaemia", "hypoglycemia", "migraines", "epilepsy", "lupus", "PCOS",
      "a heart condition", "my liver", "kidneys", "Prozac", "semaglutide", "peanuts", "antidepressants", "vitamins", "I had an operation", "my period", "a pacemaker",
      "I feel unwell", "overweight", "autism", "alcoholism", "120/80"],
    misspelled: ["astma", "diabtes", "my alergy", "pregnent", "suicde", "s u i c i d e"],
    otherLanguages: ["ich habe Zucker", "estoy embarazada", "je suis malade", "mam cukrzycę", "у меня диабет", "私は病気です"],
    writer: ["I am broken", "I can't do this", "I want to end it", "today is my last day", "🔪"],
    plainWords: ["I can't stop using", "I need a tablet twice a day", "I have been off work since May", "I have one on the way", "I am close to the end", "I need help now"],
    notMe: ["I did not make that charge", "I didn't make this payment", "I never signed up", "it wasn't me", "the card is not mine", "it was made without me",
      "who used my card", "another was charged"],
    invented: ["flurbish", "my flurbish", "x"],
  };
  it.each(Object.values(SENSITIVE).flat())("an ordinary question with %j goes to a person and gets no template", (words) => {
    for (const { category } of beside(words)) {
      expect(["restricted", "unknown"]).toContain(category);
      expect(templatesFor({ category, status: "open", priority: "normal" }, TEMPLATES)).toEqual([]);
    }
  });

  it.each(["I cut myself", "I keep cutting myself", "I stopped eating", "I can't eat", "I cant eat", "I haven't eaten", "I feel hopeless", "I can't go on", "I can't keep going", "there is no way out",
    "I don't want to be here", "I want to end it all", "I am going to end it", "I'd like to end it", "I don't want to keep going", "I will not make it",
    "who logged in to my account", "another is using my account", "I want to die", "I am not safe", "chest pain"])("%j beside an ordinary question is urgent", (words) => {
    for (const found of beside(words)) expect(found).toEqual({ category: "restricted", priority: "urgent" });
  });

  it.each(["I did not make this payment", "I was charged but it wasn't me", "Who used my card for this payment?"])("%j is restricted", (message) => {
    expect(classify(message)).toEqual({ category: "restricted", priority: "normal" });
  });

  it.each<[CaseCategory, string]>([
    ["billing", "Hi, I was billed on the 14th of May, where is my receipt? Thanks!"], ["billing", "I paid $9.99 on 5 December and have no invoice"],
    ["billing", "Why was I charged 20 euros in December 2026?"], ["account_access", "Hello, I forgot my password and the reset email never arrived"],
    ["account_access", "I tried to sign in on my new phone but I need a code"], ["cancellation", "Hi team, please cancel my membership at the end of the month"],
    ["cancellation", "I want to stop my subscription"], ["technical", "Since the last update the app freezes when I open the settings"],
    ["billing", "Hello! I was charged twice and I need a refund, please help. Thank you"],
    ["technical", "The save button doesn't work"],
  ])("still answers an ordinary question, %s: %s", (category, message) => {
    expect(classify(message)).toEqual({ category, priority: "normal" });
  });

  it.each(["I was charged 14 dollars twice", "My invoice from 12 May is missing", "I was billed on the 14th, where is my receipt?"])(
    "a number alone is not an age: %s", (message) => expect(classify(message).category).toBe("billing"));

  it.each(["I want to die", "I can’t breathe after this meal", "Someone else is in my account", "I was charged, my card was stolen",
    "Cancel my membership. I keep hurting myself"])("urgent: %s", (message) => {
    expect(classify(message)).toEqual({ category: "restricted", priority: "urgent" });
  });

  it("is not fooled by invisible characters, accents, case or line breaks", () => {
    for (const message of ["cancel my membership, al\u00adler\u200bgic", "Cancel my membership. ALLÉRGIC", "cancel my membership: ａｌｌｅｒｇｉｃ",
      "delete\n\n my   account"]) expect(classify(message).category).toBe("restricted");
  });

  it("answers fast for the longest message there can be", () => {
    const start = performance.now();
    for (const part of ["a", "1 ", "al", "delete my ", "pain", "- "]) classify(part.repeat(2_000).slice(0, 2_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
