// @vitest-environment jsdom
/** The reviewers' page: every check by hand, approval only when all are done, never one's own listing. */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ChefReview from "@/components/chefs/ChefReview";
import type { CheckKind, ChefCheck, ReviewChef } from "@/lib/chefs/types";
import { CHEF_ID, chefPages, review, server, tap, write } from "./_pages";

const list = (...chefs: ReviewChef[]) => ({ body: { chefs, more: false } });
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
  });
  it("reads the row again when it changed meanwhile, so the next answer is about what is on the screen", async () => {
    const ready = review({ missing: [] });
    const sent = server(list(ready), { status: 409, body: { error: "chef_changed", message: "This changed somewhere else." } },
      list({ ...ready, rev: 9, reports: [{ kind: "illness", detail: "Two of us got sick.", at: "2026-12-24T09:00:00Z" }] }), list());
    await open(); await tap("Approve");
    expect(document.body.textContent).toContain("Two of us got sick."); expect(document.body.textContent).toContain("Here is the latest");
    expect(document.activeElement?.textContent).toContain("Here is the latest");
    await tap("Approve");
    expect(sent.map((s) => s.body.rev)).toEqual([4, 9]);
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
    expect(sent.map((s) => s.body)).toEqual([{ id: CHEF_ID, rev: 4, action: "changes", note: "Send the new permit." }]);
  });
  it("shows more chefs on request, and keeps the longer page after an answer", async () => {
    const other = review({ id: "33333333-3333-4333-8333-333333333333", listing: { ...review().listing, name: "Later Kitchen" }, missing: [] });
    const sent = server({ body: { chefs: [review()], more: true } }, list(review(), other));
    render(<ChefReview />); await screen.findByText("Test Kitchen"); await tap("Show more");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    await tap(/Later Kitchen/); await tap("Approve");
    expect(sent.map((s) => s.path)).toEqual(["/api/chefs/review?take=100"]);
  });
  it("approves when nothing is missing", async () => {
    const sent = server(list(review({ missing: [] })));
    await open(); await tap("Approve");
    expect(sent[0].body).toEqual({ id: CHEF_ID, rev: 4, action: "approve" });
  });
  it("asks for words before it features, pauses or declines, and puts the cursor there", async () => {
    const live = review({ status: "approved", live: true, listed: true, missing: [] });
    const sent = server(list(live));
    await open(); await tap("Feature");
    const label = "Why this chef? People read this. Name any tie to us.";
    expect(screen.getByLabelText(label)).toBe(document.activeElement);
    expect((screen.getByRole("button", { name: "Put on top" }) as HTMLButtonElement).disabled).toBe(true);
    write(label, "The stew\nwe still talk about."); await tap("Put on top");
    await tap("Pause"); write("Why? The chef reads this.", "We are checking a report."); await tap("Take off the list");
    expect(sent.map((s) => s.body)).toEqual([
      { id: CHEF_ID, rev: 4, action: "feature", as: "pick", why: "The stew we still talk about." },
      { id: CHEF_ID, rev: 4, action: "hold", note: "We are checking a report." }]);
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
    server(list(review({ mine: true, missing: [] })));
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
