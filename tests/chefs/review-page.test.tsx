// @vitest-environment jsdom
/** The reviewers' page: every check by hand, approval only when all are done, never one's own listing. */
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ChefReview from "@/components/chefs/ChefReview";
import type { ReviewChef } from "@/lib/chefs/types";
import { CHEF_ID, chefPages, review, server, tap, write } from "./_pages";

const list = (...chefs: ReviewChef[]) => ({ body: { chefs } });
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
