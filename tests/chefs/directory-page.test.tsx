// @vitest-environment jsdom
/** The chefs people can hire: the contact comes one chef at a time, and a problem is two taps away. */
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChefDirectory from "@/components/chefs/ChefDirectory";
import type { ShownChef } from "@/lib/chefs/types";
import { CHEF_ID, chefPages, server, shown, tap, write } from "./_pages";

const list = (chefs: ShownChef[], more = {}) => ({ body: { chefs, more: false, asked: [], applied: false, reviewer: false, ...more } });
const open = async () => { render(<ChefDirectory />); await screen.findByRole("article"); await tap("See this chef: Test Kitchen"); };

describe("the chef list", () => {
  chefPages();
  it("says why a chef is on top, and says Sponsored when that was paid for", async () => {
    server(list([shown({ featured: { as: "pick", why: "The stew we still talk about." } }),
      shown({ id: "33333333-3333-4333-8333-333333333333", name: "Second Kitchen", featured: { as: "paid", why: "Meals for the week." } })]));
    render(<ChefDirectory />);
    const [first, second] = await screen.findAllByRole("article");
    expect(first.textContent).toContain("Our pick"); expect(first.textContent).toContain("The stew we still talk about.");
    expect(first.textContent).toContain("$300–450 a week"); expect(first.textContent).toContain("You buy the groceries.");
    expect(second.textContent).toContain("Sponsored"); expect(second.textContent).not.toContain("Our pick");
    await tap("See this chef: Second Kitchen");
    const sheet = screen.getByRole("dialog").textContent;
    for (const words of ["Sponsored", "Meals for the week.", "Batch cooking · Family meals"]) expect(sheet).toContain(words);
  });
  it("shows more chefs on request, and keeps the first ones where they are", async () => {
    server(list([shown()], { more: true }), list([shown(), shown({ id: "33333333-3333-4333-8333-333333333333", name: "Second Kitchen" })]));
    render(<ChefDirectory />); await screen.findByRole("article"); await tap("Show more chefs");
    expect(screen.getAllByRole("article").map((a) => a.textContent?.includes("Second Kitchen"))).toEqual([false, true]);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(["/api/chefs?take=50", "/api/chefs?take=100"]);
    expect(screen.queryByRole("button", { name: "Show more chefs" })).toBeNull();
  });
  it("stops at the longest page and says so", async () => {
    server(list([shown()], { more: true }));
    render(<ChefDirectory />); await screen.findByRole("article");
    for (let i = 0; i < 9; i += 1) await tap("Show more chefs");
    expect(vi.mocked(fetch).mock.calls.at(-1)?.[0]).toBe("/api/chefs?take=500");
    expect([screen.queryByRole("button", { name: "Show more chefs" }), screen.getByText("These are the first 500 chefs.").tagName]).toEqual([null, "P"]);
  });
  it("does not call a page the longest one while it loads, or when it never came", async () => {
    server(list([shown()], { more: true }));
    render(<ChefDirectory />); await screen.findByRole("article");
    for (let i = 0; i < 8; i += 1) await tap("Show more chefs");
    let answer = (_: Response) => {};
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));
    await tap("Show more chefs");
    expect([screen.queryByText(/first 500/), screen.queryByRole("button", { name: /Show more chefs/ })].map(Boolean)).toEqual([false, true]);
    await act(async () => { answer(Response.json({ error: "store_failed" }, { status: 502 })); });
    expect([screen.queryByText(/first 500/), screen.queryByRole("button", { name: /Show more chefs/ })]).toEqual([null, null]);
    expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
  });
  it("says before the contact what a cook at home can mean for the household, with the guide of its state", async () => {
    server(list([shown({ state: "CA" })])); await open();
    expect(document.body.textContent).toContain("A cook in your home can count as your employee");
    expect(document.body.textContent).toContain("Ask if sales tax is in the price.");
    expect(document.body.textContent).toContain("That is no promise about a meal. We checked only the chef, nobody else.");
    expect(screen.getByRole("link", { name: "California's guide for households" }).getAttribute("href")).toMatch(/^https:\/\/edd\.ca\.gov\//);
  });
  it("names no guide for a state whose guide was not read", async () => {
    server(list([shown({ state: "NV" })])); await open();
    expect([screen.queryByRole("link", { name: /guide/ }), document.body.textContent?.includes("Settle this with the chef before you agree.")]).toEqual([null, true]);
  });
  it("says of a chef who delivers that no background was checked, and nothing about an employee", async () => {
    server(list([shown({ service: "delivery", state: "CA" })])); await open();
    expect(document.body.textContent).toContain("We did no background check.");
    expect(document.body.textContent).not.toContain("count as your employee");
  });
  it("asks for one chef's contact only when a person wants it", async () => {
    const sent = server(list([shown()]), { body: { contact: { kind: "email", value: "kitchen@example.test" } } });
    await open();
    expect(document.body.textContent).toContain("Tell the chef about allergies yourself");
    expect([sent.length, screen.queryByText("kitchen@example.test")]).toEqual([0, null]);
    await tap("Get the contact");
    expect(sent.map((s) => [s.path, s.body])).toEqual([["/api/chefs", { action: "contact", id: CHEF_ID }]]);
    expect(screen.getByRole("link", { name: "Write an email" }).getAttribute("href")).toBe("mailto:kitchen@example.test");
  });
  it("opens a chef's website outside the app, without a way back into it", async () => {
    server(list([shown()]), { body: { contact: { kind: "web", value: "https://kitchen.example" } } });
    await open(); await tap("Get the contact");
    const link = screen.getByRole("link", { name: "Open the website" });
    expect(["href", "target", "rel"].map((a) => link.getAttribute(a))).toEqual(["https://kitchen.example", "_blank", "noopener noreferrer nofollow"]);
  });
  it("sends a report, says emergencies first, and reads the list again", async () => {
    const sent = server(list([shown()]), { body: { ok: true } }, list([]));
    await open(); await tap("Report a problem");
    expect((screen.getByRole("button", { name: "Send the report" }) as HTMLButtonElement).disabled).toBe(true);
    await tap("I got sick"); expect(document.body.textContent).toContain("call 911 first");
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    write("Tell us more, and when it was. Add a phone number if we may call you.", " On Monday\u200b evening."); await tap("Send the report");
    expect(sent[0].body).toEqual({ action: "report", id: CHEF_ID, kind: "illness", detail: "On Monday evening." });
    expect(await screen.findByText("Thank you")).toBeTruthy();
    expect(screen.getByRole("status")).toBe(document.activeElement); await tap("Done");
    expect(await screen.findByText("No chefs yet")).toBeTruthy();
  });
  it("lets a person report a chef they asked before who is off the list now, and nothing else", async () => {
    const sent = server(list([], { asked: [{ id: CHEF_ID, name: "Paused Kitchen" }] }), { body: { ok: true } }, list([]));
    render(<ChefDirectory />); await screen.findByText("Paused Kitchen"); await tap(/Paused Kitchen/);
    expect(screen.queryByRole("button", { name: "Get the contact" })).toBeNull();
    await tap("I got sick"); await tap("Send the report");
    expect(sent.map((s) => s.body)).toEqual([{ action: "report", id: CHEF_ID, kind: "illness", detail: "" }]);
  });
  it("keeps the report open when it did not go through", async () => {
    server(list([shown()]), { status: 429, body: { error: "rate_limited", message: "Too many at once. Try again later." } });
    await open(); await tap("Report a problem"); await tap("Something else"); await tap("Send the report");
    expect(screen.getByRole("alert")).toBeTruthy(); expect(screen.queryByText("Thank you")).toBeNull();
  });
  it("shows the way in for a chef, and the checking page only to a reviewer", async () => {
    server(list([]));
    const page = render(<ChefDirectory />);
    expect((await screen.findByRole("link", { name: "Do you cook? Become a chef partner" })).getAttribute("href")).toBe("/chefs/apply");
    expect(screen.queryByRole("link", { name: "Check chefs" })).toBeNull(); page.unmount();
    server(list([], { applied: true, reviewer: true })); render(<ChefDirectory />);
    expect(await screen.findByRole("link", { name: "Your chef listing" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Check chefs" }).getAttribute("href")).toBe("/chefs/review");
  });
  it("says so while chefs are off, and offers another try when the phone is offline", async () => {
    server({ status: 404, body: { error: "chefs_unavailable", message: "Chefs are not here yet." } });
    const page = render(<ChefDirectory />); expect(await screen.findByText("Chefs are not here yet.")).toBeTruthy(); page.unmount();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<ChefDirectory />); const again = await screen.findByRole("button", { name: "Try again" });
    server(list([shown()])); await act(async () => { again.click(); });
    expect(await screen.findByRole("article")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
  });
});
