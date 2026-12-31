// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReportReview from "@/components/social/ReportReview";
import ProfilePanel from "@/components/social/ProfilePanel";
import type { ReviewItem } from "@/lib/social/types";
import { makeMe, setupSocialUi } from "./_ui-harness";

const item = (over: Partial<ReviewItem> = {}): ReviewItem => ({
  targetKind: "post", targetId: "77777777-4444-4444-8444-121212121212", title: "Post", text: "Buy my tea", media: null, mediaUrl: null, posterUrl: null,
  urgent: false, up: true, gone: false, earlier: [], person: { handle: "ada", name: "Ada", active: true, you: false },
  reports: [{ reason: "Spam or scam", detail: "Sells tea", at: "2026-12-30T10:00:00Z" }], ...over,
});
let open: ReviewItem[], closed: ReviewItem[], sent: unknown, refuse: boolean;
setupSocialUi(undefined, { ready: true });
beforeEach(() => {
  open = [item()]; closed = []; sent = null; refuse = false;
  vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (refuse) return Response.json({ error: "own_report", message: "This is about you. Another reviewer has to decide." }, { status: 403 });
      sent = JSON.parse(String(init.body)); closed = open.map((i) => ({ ...i, up: false, decided: { action: "remove", at: "2026-12-31T10:00:00Z" } })); open = [];
      return Response.json({ ok: true });
    }
    const items = String(url).includes("closed") ? closed : open;
    return Response.json({ items, total: items.length });
  }));
});
const names = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("the reports screen", () => {
  it("takes a post down, says so, and finds it under Decided", async () => {
    render(<ReportReview />);
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Post by @ada" })).toBeTruthy();
    expect(screen.getByText("Buy my tea")).toBeTruthy(); expect(screen.getByText(/Sells tea/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take it down" }));
    const said = await screen.findByText(/It is hidden now/);
    expect(sent).toEqual({ targetKind: "post", targetId: item().targetId, action: "remove", seen: "2026-12-30T10:00:00Z" });
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(screen.getByText("Nothing to decide")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Decided" }));
    expect(await screen.findByRole("button", { name: "Put it back" })).toBeTruthy();
    expect(screen.getByText(/^Taken down · /)).toBeTruthy(); expect(names()).not.toContain("It is fine");
  });

  it("shows what it said when it was reported, and what it says now", async () => {
    open = [item({ text: "Lovely tea", earlier: [{ text: "Buy my tea", at: "2026-12-30T10:00:00Z" }] })];
    const { unmount } = render(<ReportReview />);
    const said = (await screen.findByRole("article")).textContent!, day = new Date("2026-12-30T10:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short" });
    expect(said).toContain("It was changed after a report. The newest text:Lovely tea");
    expect(said).toContain(`When it was reported on ${day}, it said:Buy my tea`);
    unmount();
    open = [item({ text: "", up: null, gone: true, person: null, earlier: [{ text: "Buy my tea", at: "2026-12-30T10:00:00Z" }] })];
    const { unmount: close } = render(<ReportReview />);
    expect((await screen.findByRole("article")).textContent).toContain("it said:Buy my tea");
    expect(screen.queryByText(/It was changed/)).toBeNull();
    close();
    open = [item()];
    render(<ReportReview />);
    await screen.findByText("Buy my tea");
    expect(screen.queryByText(/It was changed|it said/)).toBeNull();
  });

  it("keeps a reported photo closed until it is asked for", async () => {
    open = [item({ media: "photo", mediaUrl: "https://example.test/a.jpg", urgent: true })];
    render(<ReportReview />);
    const show = await screen.findByRole("button", { name: "Show the photo" });
    expect(screen.queryByAltText("What was reported")).toBeNull(); expect(screen.getByText("Look at this first")).toBeTruthy();
    fireEvent.click(show);
    expect(screen.getByAltText("What was reported").getAttribute("src")).toBe("https://example.test/a.jpg");
    // The link ran out: say so, and ask for a new one.
    open = [item({ media: "photo", mediaUrl: "https://example.test/b.jpg" })];
    fireEvent.error(screen.getByAltText("What was reported"));
    fireEvent.click(await screen.findByRole("button", { name: "Load it again" }));
    expect(await screen.findByRole("button", { name: "Show the photo" })).toBeTruthy();
  });

  it("says that a photo could not be loaded", async () => {
    open = [item({ media: "photo" })];
    render(<ReportReview />);
    expect(await screen.findByText("The photo could not be loaded.")).toBeTruthy();
  });

  it.each<[string, Partial<ReviewItem>, string[]]>([
    ["a post", {}, ["It is fine", "Take it down", "Pause the account"]],
    ["a hidden post", { up: false }, ["Keep it hidden", "Put it back", "Pause the account"]],
    ["a person", { up: null }, ["It is fine", "Pause the account"]],
    ["a paused person", { up: null, person: { handle: "ada", name: "Ada", active: false, you: false } }, ["Keep it paused", "Let the account back in"]],
    ["a decided person", { up: null, decided: { action: "suspend", at: "2026-12-31T10:00:00Z" }, person: { handle: "ada", name: "Ada", active: false, you: false } }, ["Let the account back in"]],
  ])("offers what fits %s", async (_what, over, labels) => {
    open = [item(over)];
    render(<ReportReview />);
    expect([...(await screen.findByRole("article")).querySelectorAll("button")].map((b) => b.textContent)).toEqual(labels);
  });

  it("offers what fits: nothing about yourself, and only closing what is gone", async () => {
    open = [item({ person: { handle: "me", name: "Me", active: true, you: true } })];
    const { unmount } = render(<ReportReview />);
    expect(await screen.findByText(/This is about you/)).toBeTruthy(); expect(names()).not.toContain("Take it down");
    unmount();
    open = [item({ up: null, gone: true })];
    render(<ReportReview />);
    expect(await screen.findByRole("button", { name: "Close the report" })).toBeTruthy(); expect(names()).not.toContain("Take it down");
  });

  it("says why a decision was refused and keeps the report", async () => {
    refuse = true;
    render(<ReportReview />);
    fireEvent.click(await screen.findByRole("button", { name: "It is fine" }));
    expect(await screen.findByRole("alert")).toBeTruthy(); expect(screen.getByRole("article")).toBeTruthy();
  });

  it("links from the profile for a reviewer only", () => {
    const panel = (reports?: number | null) => <ProfilePanel me={makeMe(reports === undefined ? {} : { reports })} circles={[]} onSaved={() => {}} onCircleToggled={() => {}} />;
    const { rerender } = render(panel());
    expect(screen.queryByRole("link", { name: /Reports/ })).toBeNull();
    rerender(panel(3));
    expect(screen.getByRole("link", { name: "Reports to decide: 3" }).getAttribute("href")).toBe("/community/review");
    rerender(panel(null)); expect(screen.getByRole("link", { name: "Reports" })).toBeTruthy();
  });
});
