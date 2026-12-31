// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { discoverParams } from "@/lib/social/discover";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

describe("what Discover asks the server for", () => {
  const ask = (filter: Parameters<typeof discoverParams>[0]["filter"], price = "", text = "") =>
    JSON.parse(JSON.stringify(discoverParams({ filter, price, text })));
  it("is the plain feed when nothing is chosen", () => expect(ask("all")).toEqual({ filter: "for_you" }));
  it("puts a typed price in the place of $8, and an invalid one does not count", () => {
    expect(ask("under_8")).toEqual({ filter: "for_you", maxCostCents: 800, sort: "price" });
    expect(ask("under_8", "12")).toEqual({ filter: "for_you", maxCostCents: 1200, sort: "price" });
    expect(ask("under_8", "-1")).toEqual({ filter: "for_you", maxCostCents: 800, sort: "price" });
    expect(ask("all", "-1")).toEqual({ filter: "for_you" });
  });
  it("combines a chip, a price and words", () => {
    expect(ask("quick", "6.5", " oats ")).toEqual({ filter: "for_you", maxCostCents: 650, sort: "price", pick: "quick", q: "oats" });
    expect(ask("sweet")).toEqual({ filter: "sweet" });
  });
});

async function openDiscover() {
  const asked: string[] = [];
  mockSocialFetch({ feedGet: (url) => {
    const p = new URL(url, "http://x").searchParams;
    asked.push([p.get("q"), p.get("maxCostCents"), p.get("pick"), p.get("cursor")].map((v) => v ?? "-").join(" "));
    if (p.get("q") === "zzz" || p.get("q") === "old") return Response.json({ items: [], nextCursor: p.get("q") === "old" ? "c9" : null });
    const name = p.get("cursor") ? "Second page" : p.get("q") ? `Found ${p.get("q")}` : p.get("maxCostCents") ? "Cheap" : "Feed post";
    return Response.json({ items: [makePost({ id: name, caption: name })], nextCursor: p.get("q") && !p.get("cursor") ? "c2" : null });
  }, postsPost: (body) => Response.json({ post: makePost({ id: String(body.caption), caption: String(body.caption) }) }) });
  render(<CommunityWorkspace />);
  const views = within(await screen.findByRole("group", { name: "Community view" }));
  fireEvent.click(views.getByRole("button", { name: "Discover" }));
  await screen.findByRole("button", { name: /^Feed post/ });
  return { asked, views };
}

describe("Discover", () => {
  it("does not load again when it opens on the feed that is there", async () => {
    expect((await openDiscover()).asked).toEqual(["- - - -"]);
  });

  it("searches once after a pause, keeps the field, and loads the next page", async () => {
    const { asked } = await openDiscover();
    const field = screen.getByRole("searchbox", { name: "Search posts" });
    field.focus();
    for (const value of ["oa", "oat", "oats"]) fireEvent.change(field, { target: { value } });
    expect(await screen.findByRole("button", { name: /^Found oats/ })).toBeTruthy();
    expect(asked).toEqual(["- - - -", "oats - - -"]);
    expect(document.activeElement).toBe(field);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("button", { name: /^Second page/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Found oats/ })).toBeTruthy();
    expect(asked.at(-1)).toBe("oats - - c2");
  });

  it("sends a typed price and a chip, and says when nothing matches", async () => {
    const { asked } = await openDiscover();
    fireEvent.click(screen.getByRole("button", { name: "Under $8" }));
    expect(await screen.findByRole("button", { name: /^Cheap/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Max $"), { target: { value: "12" } });
    expect(screen.getByRole("button", { name: "Under $12" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(asked.at(-1)).toBe("- 1200 - -"));
    fireEvent.click(screen.getByRole("button", { name: "Under $12" }));
    await waitFor(() => expect((screen.getByLabelText("Max $") as HTMLInputElement).value).toBe(""));
    expect(await screen.findByRole("button", { name: /^Feed post/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search posts" }), { target: { value: "zzz" } });
    expect(await screen.findAllByText("No posts match that. Try another word or filter.")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    // The server read the newest posts only, so the text does not say that nothing exists.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search posts" }), { target: { value: "old" } });
    expect(await screen.findAllByText("Nothing in the newest posts. Load more looks further back.")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
  });

  it("says out loud what is there", async () => {
    await openDiscover();
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain("1 post");
  });

  it("puts a new post in the feed when nothing is searched, and not among the found ones", async () => {
    await openDiscover();
    const publish = async (caption: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Create a post" }));
      fireEvent.click(await screen.findByRole("button", { name: "Tip" }));
      fireEvent.change(screen.getByLabelText("Caption"), { target: { value: caption } });
      fireEvent.click(screen.getByRole("button", { name: "Publish post" }));
    };
    await publish("Mine");
    expect(await screen.findByRole("button", { name: /^Mine/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search posts" }), { target: { value: "oats" } });
    await screen.findByRole("button", { name: /^Found oats/ });
    await publish("Mine too");
    expect(await screen.findByText("Your post is in the feed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Mine/ })).toBeNull();
  });

  it("opens a found post as a card, and goes back to the same search", async () => {
    const { asked, views } = await openDiscover();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search posts" }), { target: { value: "oats" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Found oats/ }));
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(views.getByRole("button", { name: "Discover" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Back to Discover" }));
    expect((screen.getByRole("searchbox", { name: "Search posts" }) as HTMLInputElement).value).toBe("oats");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Found oats/ })));
    expect(asked).toHaveLength(2);
    fireEvent.click(views.getByRole("button", { name: "For You" }));
    await waitFor(() => expect(screen.getByRole("article").textContent).toContain("Feed post"));
  });
});
