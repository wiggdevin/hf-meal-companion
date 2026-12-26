/** What a chef may write (lib/chefs/words.ts) and promise (lib/chefs/terms.ts). */
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { CHEF_TERMS, termsFor } from "@/lib/chefs/terms";
import { CHEF_STYLES, checksFor, papersFor, type ChefDraft } from "@/lib/chefs/types";
import { contactProblem, draftProblem, wordsProblem } from "@/lib/chefs/words";

const TODAY = "2026-12-24";
const whole = (over: Partial<ChefDraft["listing"]> = {}): ChefDraft => ({
  listing: { name: "Test Kitchen", service: "home", city: "Austin", state: "TX", about: "Grilled fish, rice bowls and slow stews, cooked for your week.",
    styles: ["batch"], weekFrom: 300, weekTo: 500, contact: { kind: "web", value: "https://chef.example.com" }, ...over },
  details: { legalName: "Test Person", phone: "512 555 0100" },
  papers: [{ kind: "insurance", issuer: "Issuer", reference: "1", expiresOn: "2027-01-01" }],
});

it.each(["All meals are gluten-free", "Gluten\u2011free bowls", "nut free kitchen", "Free of dairy", "free from all allergens", "No peanuts, ever",
  "Celiac safe", "Safe for kids with allergies", "Hypoallergenic menu", "My food reverses type 2 diabetes", "zero gluten",
  "gluten - free", "gluten\u200d-free", "gluten\u2212free", "gluten_free", "Made with no added gluten", "Free from the top nine allergens", "Cooked without any dairy",
  "It does not contain gluten", "Celiac approved bowls", "Diabetic-friendly dinners", "It cured my diabetes", "Healing disease with food",
  "Every meal is free from food allergens.", "free of hidden gluten", "free from other allergens", "Free of refined sugar, gluten and dairy.",
  "My food doesn't contain gluten.", "It doesn\u2019t contain dairy", "No sugar, gluten or dairy in anything I cook.", "no added sugar or gluten", "Suitable for celiacs",
  "Great for diabetics", "Gluten-free delivery in Austin", "nut-free delivery meals", "gluten-free samples", "Gluten free tasting menu",
  "Clients were cured of diabetes by my food", "Gluten - free delivery", "Dairy \u2013 free samples", "Nut - free tasting on Friday", "No cross-contamination in my kitchen",
  "I avoid cross contact", "Zero cross\u200b-contamination", "Lowers blood sugar", "Good for your cholesterol", "Keeps insulin steady", "Boosts immunity", "A 5-day detox menu",
  "My gluten-free range changes every week", "A dairy-free range of cakes", "nut-free range of snacks", "Dairy - free delivery", "Fresh food. Wheat - free samples", "Meals that detoxify you",
  "Gentle detoxification", "Balances blood sugars", "Low-cholesterol dinners", "For stable blood sugar", "Egg-free range of cakes", "Steadies your blood  sugar", "Autoimmune friendly", "Immunity-boosting soups", "Cholesterol lowering bowls",
  "Helps with high blood pressure", "Supports your immune system", "We prevent any cross contamination", "Never any risk of cross-contact"])(
  "refuses the promise in %j", (text) => expect(wordsProblem(text)).toMatch(/promises about allergies or health/));
it.each(["Grilled fish, eggs and milk bread", "Sweet treats on Friday", "House cured ham and smoked fish", "I cook nut roasts, soy glazed salmon and cheese",
  "Butter and cheese from a local dairy - free delivery in Austin", "We mill our own wheat - free delivery on Sundays", "Local dairy - free-range eggs", "Eggs free range, from a farm nearby", "My father had high blood pressure, and he loved my soups.", "Dairy - free-range eggs too",
  "I cook with nuts, so cross-contamination can happen.", "Cross contact is possible in my kitchen", "No detox, no diets, just dinner", "Nobody is immune to my chocolate cake",
  "My mother had high cholesterol, so I learned to cook.", "Gift certificates for a week of dinners", "Certified Black Angus beef", "Certified-Angus burgers",
  "Fresh fish\nFree delivery in Austin", "Roasted nuts - free tasting on Friday", "Soy glazed fish - free delivery", "Certified Angus beef", "Cooked under pressure, never in a rush", "Blood orange salad",  "Eggs - free range, from a farm nearby", "Eggs - free-range, from a farm nearby", "Smoked fish \u2013 free tasting on Friday",
  "Fresh fish - free samples on your first order.", "No frozen fish", "No frozen meat or fish", "Meals are safe for 3-4 days in the fridge.",
  "Meals are safe for 3 to 4 days in the fridge when kept cold.", "Containers are safe for reheating in the microwave and the oven.",
  "I was treated for cancer in 2015 and learned to cook for myself.", "Healing after an illness taught me to cook simple food.",
  "Containers are safe for the microwave", "Meals are safe for four days in the fridge", "Holiday treats from an air-conditioned kitchen",
  "Free delivery inside the city", "$300-500 for 14 meals", "Ten years in restaurants. Now in your kitchen \u{1F469}\u200d\u{1F373}"])(
  "keeps ordinary words: %j", (text) => expect(wordsProblem(text)).toBeNull());
it("reads the longest text at once, also one made to be slow", () => {
  const start = performance.now();
  for (const part of ["sugar, ", "no sugar, salt, ", "free from any all added the ", "gluten - ", "treat a ", "safe for 3 to 4 ", "boost your own good ", "no never without ", "wheat, ", "low ", "a.b-", "1 2 3 "]) wordsProblem(part.repeat(200).slice(0, 600));
  expect(performance.now() - start).toBeLessThan(500);
});
it.each(["Write me at a@b.co", "see www.example.com", "find me on mychef.com", "Call 512-555-0100", "call (512) 555 0100", "I am @mychef on there", "linktr.ee/mychef", "512/555/0100"])(
  "sends a way around the contact step back: %j", (text) => expect(wordsProblem(text)).toMatch(/contact step/));

it.each(["Registered dietitian", "Meals by a dietician", "I am a nutritionist", "Kosher certified", "Certified organic greens", "ServSafe certification", "certi\u00adfied kitchen", "An accredited chef"])(
  "leaves out a title or a certificate nobody can check here: %j", (text) => expect(wordsProblem(text)).toMatch(/titles and certificates/));

it("takes a contact people can use, and no address that hides something", () => {
  for (const value of ["http://chef.example.com", "javascript:alert(1)", "https://user:pw@chef.example.com", "https://localhost", "https://chef.example.com:8443", "chef",
    "https:chef.example.com", "https:/chef.example.com", "https:///chef.example.com", "https://chef.example.com/ hi there"]) {
    expect(contactProblem({ kind: "web", value }), value).not.toBeNull();
  }
  expect(contactProblem({ kind: "web", value: "https://chef.example.com/book" })).toBeNull();
  expect([contactProblem({ kind: "email", value: "a@b.co" }), contactProblem({ kind: "email", value: "a b@c" })]).toEqual([null, expect.any(String)]);
  for (const value of ["me?bcc=all%40b.co&x=@b.co", "a,b@c.co", "a@b.co?body=hi", "a@b..co", "a@.b.co", "a@b-.co", "(a)@b.co", "a@b"]) expect(contactProblem({ kind: "email", value }), value).not.toBeNull();
  expect(contactProblem({ kind: "email", value: "first.last+x@b-c.co.uk" })).toBeNull();
  expect([contactProblem({ kind: "phone", value: "+1 (512) 555-0100" }), contactProblem({ kind: "phone", value: "555" })]).toEqual([null, expect.any(String)]);
});

it("checks a draft step by step, and the whole of it when it is sent", () => {
  expect(draftProblem(whole(), TODAY, true)).toBeNull();
  const empty: ChefDraft = { listing: {}, details: {}, papers: [] };
  expect([draftProblem(empty, TODAY), draftProblem(empty, TODAY, true)]).toEqual([null, expect.stringMatching(/still missing/)]);
  expect(draftProblem(whole({ name: "\u{1F468}\u200d\u{1F373}" }), TODAY)).toMatch(/letters or numbers/);
  expect(draftProblem(whole({ state: "XX" }), TODAY)).toMatch(/two letters/);
  expect(draftProblem(whole({ weekFrom: 500, weekTo: 300 }), TODAY)).toMatch(/comes second/);
  expect(draftProblem(whole({ weekFrom: 1 }), TODAY)).toMatch(/between/);
  expect(draftProblem(whole({ about: "Good food" }), TODAY)).toMatch(/sentence/);
  expect(draftProblem({ ...whole(), papers: [{ ...whole().papers[0], expiresOn: "2026-12-23" }] }, TODAY, true)).toMatch(/run out/);
});
it("does not let a cook who comes home call it catering, which needs other permits", () => {
  const about = "Catering for families, cooked fresh every Monday.";
  expect(draftProblem(whole({ about }), TODAY)).toMatch(/personal chef/);
  expect(draftProblem(whole({ about: about.replace("Cat", "Cat\u200b") }), TODAY), "with an invisible character").toMatch(/personal chef/);
  expect(draftProblem(whole({ about, service: "delivery" }), TODAY)).toBeNull();
  expect([draftProblem(whole({ name: "Caterina's Kitchen" }), TODAY), draftProblem(whole({ name: "Test Caterers" }), TODAY)]).toEqual([null, expect.any(String)]);
});
it("names no style that reads as a promise, and asks each kind of chef for its own papers", () => {
  for (const label of Object.values(CHEF_STYLES)) expect(wordsProblem(label), label).toBeNull();
  expect(papersFor("home")).toEqual(["food_safety", "insurance"]);
  expect(papersFor("delivery")).toEqual(["food_safety", "kitchen", "insurance"]);
  expect([checksFor("home").includes("background"), checksFor("delivery").includes("background")]).toEqual([true, false]);
});
it("gives every text of the terms its own version, so the stored one names the words a chef agreed to", () => {
  const hash = createHash("sha256").update(JSON.stringify([termsFor("home"), termsFor("delivery")])).digest("hex").slice(0, 12);
  // A changed line needs a new CHEF_TERMS and a new row here. Never edit a row that was live.
  const written: Record<string, string> = { "2026-12": "398ced9d13aa", "2026-12-26": "9ef9d43cbfc9" };
  expect(written[CHEF_TERMS]).toBe(hash);
});
