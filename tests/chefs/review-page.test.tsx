// @vitest-environment jsdom
/** The reviewers' page: every check by hand, approval only when all are done, never one's own listing. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ChefReview from "@/components/chefs/ChefReview";
import type { CheckKind, ChefCheck, ReviewChef } from "@/lib/chefs/types";
import { CHEF_ID, chefPages, review, server, tap, write } from "./_pages";

const list = (...chefs: ReviewChef[]) => ({ body: { chefs, more: false } });
/** Every check is done and nothing waits. */
const ready = (more: Partial<ReviewChef> = {}) => review({ missing: [], checks: [], ...more });
const open = async () => { render(<ChefReview />); await screen.findByText("Test Kitchen"); await tap(/Test Kitchen/); return screen.findByRole("dialog"); };
const part = (name: string) => within(screen.getByRole("heading", { name }).closest("section")!);

describe("checking a chef", () => {
  chefPages();
  afterEach(() => { vi.useRealTimers(); });
  it("shows the paper, how to check it, and holds approval back until every check is done", async () => {
    server(list(review()));
    await open();
    expect(document.body.textContent).toContain("Test certifier · FS-1 · until Nov 30, 2027");
    expect(document.body.textContent).toContain("Look the number up with whoever gave it.");
    expect((screen.getByRole("button", { name: "Approve, once all is checked" }) as HTMLButtonElement).disabled).toBe(true);
    // No paper was sent for the insurance, so there is nothing to call right.
    expect((part("Liability insurance").getByRole("button", { name: "It checks out" }) as HTMLButtonElement).disabled).toBe(true);
    expect(part("Liability insurance").queryByRole("button", { name: "Refuse" })).toBeNull();
  });
  it("tells the reviewer what each kind of chef has to show: open counties, or the state's papers for shops and airless bags", async () => {
    server(list(review())); await open();
    for (const said of ["approve only if each one is on your list of counties that said yes", "Never look up court records yourself.", "wait at least 5 working days", "and pay for it"])
      expect(document.body.textContent).toContain(said);
    cleanup(); server(list(review({ listing: { ...review().listing, service: "delivery" }, missing: ["identity", "food_safety", "kitchen", "insurance", "tasting"] })));
    await open();
    expect(document.body.textContent).not.toContain("Ask in which counties they cook");
    for (const said of ["The permit must name this chef or their business and this kitchen", "ask for the state registration", "ask for the state's written approval"])
      expect(document.body.textContent).toContain(said);
  });
  it("sends one check with the chef's revision, and a background check with one year", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z"), toFake: ["Date"] });
    const sent = server(list(review()), list(review({ rev: 5 })));
    await open();
    part("Food safety certificate").getByRole("button", { name: "It checks out" }).click();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.waitFor(() => expect((part("Background check").getByRole("button", { name: "It checks out" }) as HTMLButtonElement).disabled).toBe(false));
    part("Background check").getByRole("button", { name: "It checks out" }).click();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((s) => s.body)).toEqual([
      { id: CHEF_ID, rev: 4, action: "verify", kind: "food_safety" },
      { id: CHEF_ID, rev: 5, action: "verify", kind: "background", expiresOn: "2027-12-25" }]);
  });
  const good = (kind: CheckKind, more: Partial<ChefCheck> = {}): ChefCheck => ({ kind, state: "verified", issuer: null, reference: null, expiresOn: null, person: "Test Person", fits: true, ...more });
  it("speaks about the new paper while a checked one still holds, and refuses only the new one", async () => {
    const old = good("insurance", { issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" });
    server(list(review({ missing: [], status: "approved", live: true, checks: [old, { ...old, state: "given", reference: "INS-8", expiresOn: "2028-06-30" }] })));
    await open();
    const card = part("Liability insurance");
    expect([card.queryByText("New one to check"), card.queryByText("Checked")].map(Boolean)).toEqual([true, false]);
    expect(card.getByText("Test insurer · INS-8 · until Jun 30, 2028")).toBeTruthy();
    expect(card.getByText("Checked before: Test insurer · INS-7 · until Jun 30, 2027")).toBeTruthy();
    expect(card.getAllByRole("button").map((b) => b.textContent)).toEqual(["It checks out", "Refuse"]);
  });
  it("asks for every check again that was done for another person or state, papers too, and holds approval back", async () => {
    const was = { person: "Somebody Else", fits: false }, paper = { issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" };
    const sent = server(list(review({ missing: ["identity", "insurance"], checks: [good("identity", was), good("insurance", { ...paper, ...was }), good("tasting")] })));
    await open();
    expect((screen.getByRole("button", { name: "Approve, once all is checked" }) as HTMLButtonElement).disabled).toBe(true);
    for (const name of ["ID", "Liability insurance"]) {
      expect(part(name).getByText("This was checked for Somebody Else. Do it again for the legal name above.")).toBeTruthy();
      expect(part(name).getAllByRole("button").map((x) => [x.textContent, (x as HTMLButtonElement).disabled])).toEqual([["It checks out", false], ["Refuse", false]]);
    }
    await act(async () => { part("Liability insurance").getByRole("button", { name: "It checks out" }).click(); });
    expect(sent[0].body).toEqual({ id: CHEF_ID, rev: 4, action: "verify", kind: "insurance" });
    const listing = { ...review().listing, service: "delivery" as const, state: "NV" };
    cleanup(); server(list(review({ listing, missing: ["kitchen"], checks: [good("kitchen", { ...paper, fits: false })] }))); await open();
    expect(part("Kitchen permit").getByText("The state changed since this check. Do it again.")).toBeTruthy();
  });
  it.each([["2027-01-20", true], ["2027-06-30", false]])("offers to renew a background check that ends on %s: %s", async (expiresOn, offered) => {
    vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z"), toFake: ["Date"] });
    server(list(review({ missing: [], checks: [good("background", { expiresOn })] })));
    await open();
    expect(part("Background check").queryByRole("button", { name: "Checked again" }) !== null).toBe(offered);
    expect(part("Background check").queryByText(/Order it at the screening company/) !== null, "how to do it stands next to the button").toBe(offered);
  });
  it("reads the row again when it changed meanwhile, so the next answer is about what is on the screen", async () => {
    const chef = ready(), sent = server(list(chef), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } },
      list({ ...chef, rev: 9, reports: [{ kind: "illness", detail: "Two of us got sick.", at: "2026-12-24T09:00:00Z" }] }), list());
    await open(); await tap("Approve");
    expect(document.body.textContent).toContain("Two of us got sick."); expect(document.body.textContent).toContain("Here is the latest");
    expect(document.activeElement?.textContent).toContain("Here is the latest");
    await tap("Approve");
    expect(sent.map((s) => s.body.rev)).toEqual([4, 9]);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes("also")), "the open chef stays, however far down").toEqual([`/api/chefs/review?take=50&also=${CHEF_ID}`]);
  });
  it("closes the reports of a chef who is not live without talk of the list", async () => {
    server(list(review({ status: "declined", reports: [{ kind: "other", detail: "Late.", at: "2026-12-24T09:00:00Z" }] })));
    await open();
    expect(screen.getByRole("button", { name: "Close the reports" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Put back on the list" })).toBeNull();
  });
  it("opens a declined application again only in so many words", async () => {
    const sent = server(list(review({ status: "declined", missing: [] })));
    await open();
    for (const name of ["Ask for a change", "Decline", "Pause"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await tap("Open it again"); write("What should change? The chef reads this and can send it again.", "Send the new permit."); await tap("Let them send it again");
    expect(sent.map((s) => s.body)).toEqual([{ id: CHEF_ID, rev: 4, action: "reopen", note: "Send the new permit." }]);
  });
  it("takes back a question that a colleague's answer made wrong", async () => {
    const sent = server(list(review({ live: true })), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } },
      list(review({ status: "declined", rev: 5, note: "The permit was false." })));
    await open(); await tap("Ask for a change"); write("What should change? The chef reads this.", "A new photo, please."); await tap("Send to the chef");
    for (const words of ["Here is the latest", "This chef was declined.", "The permit was false."]) expect(document.body.textContent).toContain(words);
    expect([screen.queryByRole("textbox"), screen.queryByRole("button", { name: "Send to the chef" }), sent.length]).toEqual([null, null, 1]);
  });
  it("waits with the approval for a new paper, although the old one still holds", async () => {
    const old = good("insurance", { issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" });
    server(list(ready({ live: true, checks: [old, { ...old, state: "given", reference: "INS-8" }] })));
    await open();
    expect((screen.getByRole("button", { name: "Approve, once all is checked" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it.each([["verified", ["It checks out"]], ["given", ["It checks out", "Refuse"]]] as const)("says why a paper that ran out (%s) can't be checked off", async (state, buttons) => {
    vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z"), toFake: ["Date"] });
    const paper = { ...good("insurance", { issuer: "Test insurer", reference: "INS-7", expiresOn: "2026-12-24" }), state };
    server(list(review({ missing: ["insurance", "background"], checks: [paper, good("background", { expiresOn: "2026-12-24" })] })));
    await open();
    const card = part("Liability insurance"), check = part("Background check");
    expect([card.queryByText("Ran out"), card.queryByText("This paper has run out. The chef has to send a new one.")].map(Boolean)).toEqual([true, true]);
    expect(card.getAllByRole("button").map((b) => b.textContent)).toEqual(buttons);
    expect((card.getByRole("button", { name: "It checks out" }) as HTMLButtonElement).disabled).toBe(true);
    expect([check.queryByText("Ran out"), check.queryByText("This check has run out. Do it again.")].map(Boolean)).toEqual([true, true]);
    expect((check.getByRole("button", { name: "It checks out" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("does not call a refused background check run out, and accepts no newer paper that ran out itself", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z"), toFake: ["Date"] });
    const old = good("insurance", { issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" });
    server(list(review({ missing: ["background"], checks: [{ ...good("background", { expiresOn: "2026-12-24" }), state: "refused" }, old, { ...old, state: "refused", reference: "INS-8", expiresOn: "2026-12-24" }] })));
    await open();
    expect([part("Background check").queryByText("Refused"), part("Background check").queryByText(/run out/)].map(Boolean)).toEqual([true, false]);
    expect(part("Liability insurance").getByText("Refused, a newer one: Test insurer \u00b7 INS-8 \u00b7 until Dec 24, 2026. It has run out.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "The newer one checks out" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("still accepts a new paper that was refused while the old one holds", async () => {
    const old = good("insurance", { issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" });
    const sent = server(list(ready({ status: "approved", live: true, checks: [old, { ...old, state: "refused", reference: "INS-8", expiresOn: "2028-06-30" }] })));
    await open();
    const card = part("Liability insurance");
    expect(card.getByText("Refused, a newer one: Test insurer · INS-8 · until Jun 30, 2028")).toBeTruthy();
    expect(card.getAllByRole("button").map((b) => b.textContent)).toEqual(["The newer one checks out", "Take it back"]);
    await tap("The newer one checks out");
    expect(sent[0].body).toEqual({ id: CHEF_ID, rev: 4, action: "verify", kind: "insurance" });
  });
  it("says nothing about a refusal for a name the chef no longer uses", async () => {
    const no: ChefCheck = { ...good("identity", { person: "Somebody Else", fits: false }), state: "refused" };
    server(list(review({ missing: ["identity"], checks: [no] }))); await open();
    expect(part("ID").queryByText("To check")).toBeTruthy();
    cleanup(); server(list(ready({ checks: [no, good("identity")] }))); await open();
    expect([part("ID").queryByText("Checked"), part("ID").queryByText(/Refused/)].map(Boolean)).toEqual([true, false]);
  });
  it("shows the same words again when the next answer fails the same way", async () => {
    server(list(ready()), { status: 409, body: { error: "chef_expired", message: "This paper has run out." } });
    await open(); await tap("Approve");
    const first = screen.getByRole("alert"); await tap("Approve");
    expect([screen.getByRole("alert") === first, document.activeElement?.contains(screen.getByRole("alert"))]).toEqual([false, true]);
  });
  /** Holds the next answer back until it is let go; the server gives its replies in the order they were asked for. */
  const held = () => {
    const reply = vi.mocked(fetch).getMockImplementation()!, wait = { go: () => {} };
    vi.mocked(fetch).mockImplementationOnce(async (...args) => { const res = reply(...args); await new Promise<void>((go) => { wait.go = go; }); return res; });
    return () => act(async () => { wait.go(); });
  };
  const close = () => act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Close" })[1]); });
  const other = (more: Partial<ReviewChef> = {}) => ready({ id: "33333333-3333-4333-8333-333333333333", listing: { ...review().listing, name: "Later Kitchen" }, ...more });
  const part1 = (...chefs: ReviewChef[]) => ({ body: { chefs, more: true } });
  it("keeps the longer page when an answer for the shorter one comes later", async () => {
    server(part1(ready()), part1(ready({ status: "approved", listed: true })), list(ready(), other()), list(ready({ status: "approved", listed: true }), other()));
    await open(); const late = held();
    await tap("Approve"); await close(); await tap("Show more"); expect(await screen.findByText("Later Kitchen")).toBeTruthy();
    await late(); // the longer page was read before the answer was stored, so it is read again
    expect([screen.queryByText("Later Kitchen"), screen.queryByText("Listed")].map(Boolean)).toEqual([true, true]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
  it("drops a longer page that was read before an answer and comes after it", async () => {
    server(part1(ready()), list(ready(), other()), list(ready({ status: "approved", listed: true }), other()));
    render(<ChefReview />); await screen.findByText("Test Kitchen"); const late = held();
    await tap("Show more"); await tap(/Test Kitchen/); await tap("Approve"); await late();
    expect([screen.queryByText("Listed"), screen.queryByText("Waiting"), screen.queryByRole("button", { name: "Show more" })].map(Boolean)).toEqual([true, true, false]);
  });
  it("asks for more again after an error, without the old words", async () => {
    server(part1(ready()), { status: 500, body: { error: "internal" } }, list(ready(), other()));
    render(<ChefReview />); await screen.findByText("Test Kitchen"); await tap("Show more");
    expect(await screen.findByRole("alert")).toBeTruthy(); const late = held(); await tap("Show more");
    expect([screen.queryByRole("alert"), screen.getByRole("button", { name: /Show more/ }).getAttribute("aria-busy")]).toEqual([null, "true"]);
    await late(); expect(screen.getByText("Later Kitchen")).toBeTruthy();
  });
  it("shows more chefs on request, and keeps the longer page after an answer", async () => {
    const other = review({ id: "33333333-3333-4333-8333-333333333333", listing: { ...review().listing, name: "Later Kitchen" }, missing: [], checks: [] });
    const sent = server({ body: { chefs: [review()], more: true } }, list(review(), other));
    render(<ChefReview />); await screen.findByText("Test Kitchen"); await tap("Show more");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    await tap(/Later Kitchen/); await tap("Approve");
    expect(sent.map((s) => s.path)).toEqual(["/api/chefs/review?take=100"]);
  });
  it("approves when nothing is missing", async () => {
    const sent = server(list(ready()));
    await open(); await tap("Approve");
    expect(sent[0].body).toEqual({ id: CHEF_ID, rev: 4, action: "approve" });
  });
  it("asks for words before it features, pauses or declines, and puts the cursor there", async () => {
    const live = review({ status: "approved", live: true, listed: true, missing: [] });
    const sent = server(list(live));
    await open(); await tap("Feature");
    const label = "Why this chef? People read this. Name any tie to us.";
    expect(screen.queryByRole("button", { name: "Sponsor" }), "no paid spot").toBeNull();
    expect(screen.getByLabelText(label)).toBe(document.activeElement);
    expect((screen.getByRole("button", { name: "Put on top" }) as HTMLButtonElement).disabled).toBe(true);
    write(label, "The stew\nwe still talk about."); await tap("Put on top");
    const why = "Why? The chef reads this. You can leave it empty.";
    await tap("Pause"); write(why, "We are checking a report."); await tap("Take off the list");
    await tap("Pause"); write(why, "Words for the chef."); await tap("Feature");
    expect((screen.getByLabelText(label) as HTMLTextAreaElement).value, "never what was meant for the chef alone").toBe("");
    await tap("Pause"); await tap("Take off the list");
    expect(sent.map((s) => s.body)).toEqual([
      { id: CHEF_ID, rev: 4, action: "feature", as: "pick", why: "The stew we still talk about." },
      { id: CHEF_ID, rev: 4, action: "hold", note: "We are checking a report." },
      { id: CHEF_ID, rev: 4, action: "hold", note: "" }]);
  });
  it("puts a report first and lets the reviewer list the chef again", async () => {
    const sent = server(list(review({ status: "approved", live: true, missing: [], held: true, heldBy: "report",
      reports: [{ kind: "illness", detail: "Two of us got sick.", at: "2026-12-24T09:00:00Z" }] })));
    render(<ChefReview />); expect(await screen.findByText("Reported")).toBeTruthy();
    await tap(/Test Kitchen/);
    expect(document.body.textContent).toContain("I got sick · Dec 24, 2026"); expect(document.body.textContent).toContain("Two of us got sick.");
    await tap("Put back on the list");
    expect(sent[0].body).toEqual({ id: CHEF_ID, rev: 4, action: "release" });
  });
  it("gives a reviewer no buttons for their own listing", async () => {
    server(list(ready({ mine: true })));
    await open();
    expect(document.body.textContent).toContain("Somebody else has to check it.");
    for (const name of ["Approve", "It checks out", "Refuse", "Take it back", "Decline"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });
  it("tells anyone else that there is nothing here, with nothing to try again", async () => {
    server({ status: 404, body: { error: "not_found", message: "There is nothing here." } });
    render(<ChefReview />);
    expect(await screen.findByText("There is nothing here.")).toBeTruthy();
    expect([screen.queryByRole("alert"), screen.queryByRole("button", { name: "Try again" })]).toEqual([null, null]);
  });
});
