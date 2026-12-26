// @vitest-environment jsdom
/** Become a chef partner: one question at a time, saved after each, and later the chef's own listing. */
import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ChefApply from "@/components/chefs/ChefApply";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import type { MyChef } from "@/lib/chefs/types";
import { chefPages, mine, server, tap, write } from "./_pages";

const me = (chef: MyChef | null, leads = 0) => ({ body: { chef, leads, reviewer: false } });
const blank = { listing: {}, details: {}, papers: [], checks: [], missing: [], status: "draft" as const, rev: 1 };
const open = async (heading: string) => { render(<ChefApply />); await screen.findByRole("heading", { name: heading }); };

describe("the chef application page", () => {
  chefPages();
  it("saves each answer with the revision it was made on, then asks the next question", async () => {
    const sent = server(me(null), me(mine({ ...blank, listing: { service: "home" } })));
    await open("Where do you cook?");
    await tap(/At the customer's home/);
    expect(await screen.findByRole("heading", { name: "Your name and price" })).toBe(document.activeElement);
    write("City", "Austin"); write("State", "tx1"); write("Your name or business", "Test Kitchen");
    write("A week, from ($)", "$300"); write("A week, to ($)", "450");
    await tap("Next");
    expect(sent.map((s) => [s.path, s.body.action, s.body.rev])).toEqual([["/api/chefs/me", "save", 0], ["/api/chefs/me", "save", 1]]);
    expect(sent[1].body.listing).toEqual({ service: "home", styles: undefined, name: "Test Kitchen", city: "Austin", state: "TX", weekFrom: 300, weekTo: 450 });
    expect(await screen.findByRole("heading", { name: "Your food" })).toBeTruthy();
  });
  it("says what is wrong before anything is sent, and keeps the text", async () => {
    const sent = server(me(mine({ ...blank, listing: { ...mine().listing, about: undefined, styles: undefined } })));
    await open("Your food");
    write("In your own words", "Everything I cook is gluten-free and slow."); await tap("Batch cooking"); await tap("Next");
    expect(screen.getByRole("alert").textContent).toContain("Leave out promises about allergies or health");
    expect(sent).toEqual([]);
    expect((screen.getByLabelText("In your own words") as HTMLTextAreaElement).value).toContain("gluten-free");
  });
  it("shows what the chef agrees to, and sends the version of it", async () => {
    const sent = server(me(mine({ status: "draft" })), me(mine()));
    await open("Ready to send");
    expect(document.body.textContent).toContain("an ID and a background check");
    await tap("Agree and send");
    expect(sent.map((s) => [s.body.action, s.body.terms, s.body.rev])).toEqual([["send", CHEF_TERMS, 4]]);
    expect(await screen.findByRole("heading", { name: "We have your application" })).toBeTruthy();
  });
  const basics = () => { write("City", "Austin"); write("State", "TX"); write("Your name or business", "Test Kitchen"); write("A week, from ($)", "300"); write("A week, to ($)", "450"); };
  it("keeps the step open with the server's words when a save is refused", async () => {
    server(me(mine({ ...blank, listing: { service: "home" } })), { status: 400, body: { error: "chef_words", message: "Please pick a real city." } });
    await open("Your name and price"); basics();
    await tap("Next");
    expect((await screen.findByRole("alert")).textContent).toContain("real city");
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Austin");
  });
  it("starts again from the latest answers when they changed on another phone, and the next save goes through", async () => {
    const first = mine({ ...blank, listing: { service: "home" } }), latest = mine({ ...blank, rev: 7, listing: { service: "home", city: "Houston" } });
    const sent = server(me(first), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } }, me(latest));
    await open("Your name and price"); basics();
    await tap("Next");
    expect((await screen.findByRole("alert")).textContent).toContain("Here is the latest");
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Houston");
    basics(); await tap("Next");
    expect(sent.map((s) => s.body.rev)).toEqual([1, 7]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("keeps what the chef typed when only a check changed meanwhile, and saves it at once", async () => {
    const at = (rev: number) => mine({ status: "submitted", rev });
    const sent = server(me(at(4)), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } }, me(at(5)), me(mine({ status: "draft", rev: 6 })));
    await open("We have your application"); await tap(/Your food/);
    write("In your own words", "Braised beans and roasted squash, all week."); await tap("Next");
    expect(await screen.findByRole("heading", { name: "Ready to send" })).toBeTruthy();
    expect(sent.map((s) => [s.body.rev, (s.body.listing as { about: string }).about])).toEqual([4, 5].map((rev) => [rev, "Braised beans and roasted squash, all week."]));
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("does not send an application past words of a reviewer the chef has not read", async () => {
    const sent = server(me(mine({ status: "draft" })), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } }, me(mine({ status: "changes", rev: 5, note: "Lower the price." })));
    await open("Ready to send"); await tap("Agree and send");
    expect(await screen.findByRole("heading", { name: "One thing to change" })).toBeTruthy();
    expect([sent.length, document.body.textContent?.includes("Lower the price.")]).toEqual([1, true]);
  });
  it("tells a paused chef what to change, next to why it is paused", async () => {
    server(me(mine({ status: "changes", live: true, held: true, heldWhy: "We check a report.", note: "Send a newer certificate." })));
    await open("Your listing is paused");
    for (const words of ["We check a report.", "What we asked you to change", "Send a newer certificate."]) expect(document.body.textContent).toContain(words);
  });
  it.each([["2027-11-30", "Waiting for us", false], ["2020-01-01", "Ran out", true]])("says what is up with a background check until %s that does not count", async (expiresOn, label, dated) => {
    server(me(mine({ missing: ["background"], checks: [{ kind: "background", state: "verified", issuer: null, reference: null, expiresOn, person: "Old Name", fits: false }] })));
    await open("We have your application");
    const row = screen.getByText("Background check").closest(".list-row")!.textContent;
    expect([row?.includes(label), row?.includes("Until")]).toEqual([true, dated]);
  });
  it("calls a check refused only for the name the chef has now", async () => {
    const no = (more: Partial<MyChef["checks"][number]> = {}) => ({ kind: "identity" as const, state: "refused" as const, issuer: null, reference: null, expiresOn: null, person: "Test Person", fits: true, ...more });
    const other = { person: "Other Name", fits: false };
    for (const [checks, missing, label] of [[[no()], ["identity"], "Not accepted"], [[no(other)], ["identity"], "We call you"],
      [[no(other), no({ state: "verified" as const })], [], "Checked"]] as [MyChef["checks"], MyChef["missing"], string][]) {
      cleanup(); server(me(mine({ missing, checks }))); await open("We have your application");
      expect(screen.getByText("ID").closest(".list-row")!.textContent).toBe(`ID${label}`);
    }
  });
  it("says that a paper ran out while it waited", async () => {
    const given = { kind: "insurance" as const, state: "given" as const, issuer: "Test insurer", reference: "INS-7", person: null, fits: true };
    for (const [expiresOn, missing, label] of [["2020-01-01", ["insurance"], "Ran out"], ["2999-01-01", ["insurance"], "Waiting for us"], ["2999-01-01", [], "New one waiting"]] as [string, MyChef["missing"], string][]) {
      cleanup(); server(me(mine({ missing, checks: [{ ...given, expiresOn }] }))); await open("We have your application");
      expect(screen.getByText("Liability insurance").closest(".list-row")!.textContent).toContain(label);
    }
  });
  it("leaves the way of cooking as it was when the change is refused", async () => {
    const about = "Catering for families, cooked fresh every Monday.", chef = mine({ status: "approved", live: true, listed: true });
    const sent = server(me({ ...chef, listing: { ...chef.listing, service: "delivery", about } }));
    await open("You are listed"); await tap(/Where you cook/);
    await tap("At the customer's home You use their kitchen and tools. They buy the groceries.");
    expect([sent.length, screen.getByRole("alert").textContent]).toEqual([0, expect.stringContaining("catering")]);
    await tap("Back"); await tap(/Kitchen permit/);
    expect(screen.getByRole("heading", { name: "Kitchen permit" })).toBeTruthy();
  });
  it("lets a chef go back from words that were refused, and keeps them there", async () => {
    const saved = mine({ ...blank, listing: { service: "home", name: "Test Kitchen", city: "Austin", state: "TX", weekFrom: 300, weekTo: 450 } });
    const sent = server(me(saved), me({ ...saved, rev: 2 }));
    await open("Your food"); write("In your own words", "Everything I cook is gluten-free and fresh."); await tap("Batch cooking"); await tap("Next");
    expect(screen.getByRole("alert").textContent).toContain("Leave out promises");
    await tap("Back"); write("City", "Dallas"); await tap("Next");
    expect(await screen.findByRole("heading", { name: "Your food" })).toBeTruthy();
    expect(sent.map((s) => s.body.listing)).toEqual([{ ...saved.listing, city: "Dallas" }]);
    expect([(screen.getByLabelText("In your own words") as HTMLTextAreaElement).value, screen.queryByRole("alert")]).toEqual(["Everything I cook is gluten-free and fresh.", null]);
  });
  it("says in our words, not in a bubble of the browser, what is wrong", async () => {
    server(me(mine({ status: "draft" }))); await open("Ready to send");
    expect(document.querySelector("form")!.noValidate).toBe(true);
  });
  it("keeps saying what the reviewer asked for until the chef sends it", async () => {
    const note = "Please lower the price.";
    server(me(mine({ status: "changes", note })), me(mine({ status: "draft", note })), me(mine()));
    await open("One thing to change"); await tap(/Your food/);
    expect(document.body.textContent).toContain(note);
    await tap("Next"); await screen.findByRole("heading", { name: "Ready to send" });
    expect(document.body.textContent).toContain(note);
    await tap("Agree and send"); await screen.findByRole("heading", { name: "We have your application" });
    expect(document.body.textContent).not.toContain(note);
  });
});

describe("the chef's own listing", () => {
  chefPages();
  it.each<[string, Partial<MyChef>, string]>([
    ["We have your application", {}, "call you to taste your food"],
    ["One thing to change", { status: "changes", note: "Please send a newer certificate." }, "newer certificate"],
    ["Your listing is paused", { status: "approved", live: true, held: true }, "will call you"],
    ["You are on a break", { status: "approved", live: true, away: true, missing: [] }, "Nobody sees your listing"],
    ["Your listing is off", { status: "approved", live: true, missing: ["identity", "insurance"] }, "ID and liability insurance"],
    ["Your listing is off", { status: "approved", live: true, missing: [] }, "no chefs in your state for now"],
    ["Your listing is off", { status: "submitted", live: true, missing: [] }, "when we have looked at what you changed"],
    ["Your listing is off", { status: "draft", live: true, missing: [] }, "when you have sent your changes"],
    ["Not this time", { status: "declined", note: "We only list chefs in Texas now." }, "only list chefs in Texas"],
  ])("says: %s", async (title, chef, words) => {
    server(me(mine(chef)));
    await open(title);
    expect(document.body.textContent).toContain(words);
  });
  it("counts the people who asked, and a break takes one tap", async () => {
    const listed = mine({ status: "approved", live: true, listed: true, missing: [] });
    const sent = server(me(listed, 1), me({ ...listed, listed: false, away: true }));
    await open("You are listed");
    expect(document.body.textContent).toContain("1 person asked for your contact in the last 30 days.");
    await tap("Take a break");
    expect(sent[0].body).toEqual({ action: "away", away: true });
    expect(await screen.findByRole("button", { name: "Come back" })).toBeTruthy();
  });
  it("opens one line to change it, and goes from there straight to sending", async () => {
    const listed = mine({ status: "approved", live: true, listed: true, missing: [] });
    server(me(listed), me({ ...listed, status: "draft" }));
    await open("You are listed"); await tap(/How people reach you/);
    expect(screen.getByRole("heading", { name: "How do people reach you?" })).toBe(document.activeElement);
    write("Email address", "new@example.test"); await tap("Next");
    expect(await screen.findByRole("heading", { name: "Ready to send" })).toBeTruthy();
    await tap("Back"); expect(screen.getByRole("heading", { name: "How do people reach you?" })).toBeTruthy();
    await tap("Back"); expect(await screen.findByRole("button", { name: "Check and send" })).toBeTruthy();
  });
  it.each([[/Where you cook/, "Where do you cook?"], [/Your legal name and phone/, "Who are you?"]])("has a line for %s", async (line, heading) => {
    server(me(mine({ status: "approved", live: true, listed: true, missing: [] })));
    await open("You are listed"); await tap(line);
    expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
  });
  it("Back from the last step of an edit always moves, also before the first approval", async () => {
    server(me(mine()), me(mine({ status: "draft" })));
    await open("We have your application"); await tap(/Your food/); await tap("Next");
    await tap("Back"); expect(screen.getByRole("heading", { name: "Your food" })).toBeTruthy();
    await tap("Back"); expect(screen.getByRole("heading", { name: "Ready to send" })).toBeTruthy();
  });
  it("a declined chef can't change the listing", async () => {
    server(me(mine({ status: "declined", note: "No." })));
    await open("Not this time");
    expect(screen.queryByText("Your listing")).toBeNull();
  });
});
