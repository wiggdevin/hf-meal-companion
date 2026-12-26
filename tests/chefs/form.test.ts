/** The chef application on the phone: which step comes next and what is sent. */
import { describe, expect, it } from "vitest";
import { chefMeSchema } from "@/lib/chefs/schema";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import { draftOf, formOf, nextStep, stepDone, stepsFor, withStep, type ChefForm } from "@/lib/chefs/form";
import { draftProblem } from "@/lib/chefs/words";

const HOME: ChefForm = {
  service: "home", styles: ["batch"], text: {
    name: "Test Kitchen", city: "Austin", state: "TX", weekFrom: "300", weekTo: "450",
    about: "Slow stews and rice bowls, cooked in your kitchen.", contactKind: "email", contact: "kitchen@example.test",
    legalName: "Test Person", phone: "512 555 0100",
    "food_safety.issuer": "Test certifier", "food_safety.reference": "FS-1", "food_safety.expiresOn": "2027-11-30",
    "insurance.issuer": "Test insurer", "insurance.reference": "INS-7", "insurance.expiresOn": "2027-06-30",
  },
};
const without = (...keys: string[]): ChefForm => ({ ...HOME, text: Object.fromEntries(Object.entries(HOME.text).filter(([k]) => !keys.includes(k))) });

describe("the chef application", () => {
  it("asks for a kitchen permit only when the food is delivered", () => {
    expect(stepsFor("home")).toEqual(["service", "basics", "food", "contact", "person", "food_safety", "insurance", "send"]);
    expect(stepsFor("delivery")).toEqual(["service", "basics", "food", "contact", "person", "food_safety", "kitchen", "insurance", "send"]);
    expect(nextStep({ ...HOME, service: "delivery" })).toBe("kitchen");
  });
  it("opens at the first step that still needs something, and after an edit goes straight to the end", () => {
    expect(nextStep({ styles: [], text: {} })).toBe("service");
    expect([nextStep(without("city")), nextStep(without("insurance.expiresOn")), nextStep(HOME), nextStep(HOME, "food")])
      .toEqual(["basics", "insurance", "send", "send"]);
    expect([stepDone("food", { ...HOME, styles: [] }), stepDone("food", HOME), stepDone("send", HOME)]).toEqual([false, true, false]);
  });
  it("saves one step at a time, and comes back to a step with words that were not saved", () => {
    const typed: ChefForm = { ...HOME, styles: ["family"], text: { ...HOME.text, name: "New name", about: "Words that were refused.", contactKind: "phone", contact: "512 555 0111" } };
    const saved = withStep(HOME, "basics", typed);
    expect(saved).toEqual({ ...HOME, text: { ...HOME.text, name: "New name" } });
    expect([nextStep(saved, "basics", typed), nextStep(withStep(saved, "food", typed), "food", typed), nextStep(saved, "contact", typed)]).toEqual(["food", "contact", "send"]);
    expect([withStep(HOME, "food", typed).styles, withStep(HOME, "contact", typed).text.contactKind, withStep(HOME, "service", { ...typed, service: "delivery" }).service])
      .toEqual([["family"], "phone", "delivery"]);
    // A chef who never touches the kind of contact means the first one, a website.
    const web = { ...without("contact", "contactKind").text, contact: "https://chef.example.com" };
    expect(draftOf(withStep(without("contact", "contactKind"), "contact", { ...HOME, text: web })).listing.contact).toEqual({ kind: "web", value: "https://chef.example.com" });
  });
  it("sends only what is filled in: a half paper and an empty price are left out, never sent as 0", () => {
    const { listing, papers } = draftOf(without("weekTo", "insurance.reference"));
    expect([listing.weekFrom, listing.weekTo]).toEqual([300, undefined]);
    expect(papers.map((p) => p.kind)).toEqual(["food_safety"]);
    expect(draftOf({ styles: [], text: { name: "   " } }).listing.name).toBeUndefined();
  });
  it("leaves the kitchen permit out for a chef who changed to cooking at homes", () => {
    const text = { ...HOME.text, "kitchen.issuer": "Test county", "kitchen.reference": "K-1", "kitchen.expiresOn": "2027-05-01" };
    expect(draftOf({ ...HOME, service: "delivery", text }).papers.map((p) => p.kind)).toEqual(["food_safety", "kitchen", "insurance"]);
    expect(draftOf({ ...HOME, text }).papers.map((p) => p.kind)).toEqual(["food_safety", "insurance"]);
  });
  it("cleans pasted text, so the server takes what the phone took", () => {
    const pasted = { ...HOME, text: { ...HOME.text, name: "\u202eTest\u200b Kitchen\u2028", city: "\u200b",
      about: "Slow stews\tand rice bowls 👨\u200d🍳\r\ncooked in your kitchen." } };
    const { listing, details, papers } = draftOf(pasted);
    expect([listing.name, listing.city, listing.about]).toEqual(["Test Kitchen", undefined, "Slow stews and rice bowls 👨\u200d🍳\ncooked in your kitchen."]);
    expect(stepDone("basics", pasted)).toBe(false);
    expect(chefMeSchema.safeParse({ action: "send", rev: 1, listing, details, papers, terms: CHEF_TERMS }).success).toBe(true);
  });
  it("reads a saved draft back as the same form, and the whole form is ready to send", () => {
    const draft = draftOf(HOME);
    expect(draftOf(formOf(draft))).toEqual(draft);
    expect(formOf(null)).toEqual({ styles: [], text: {} });
    expect(draftProblem(draft, "2026-12-25", true)).toBeNull();
  });
});
