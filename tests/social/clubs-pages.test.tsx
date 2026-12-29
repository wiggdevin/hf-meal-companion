// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ClubsPanel from "@/components/social/ClubsPanel";
import type { SocialClubView } from "@/lib/social/types";
import { mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const club = (name: string): SocialClubView => ({
  id: name, slug: name, name, description: "", focus: "running", creatorHandle: "ana", creatorDisplayName: "Ana",
  memberCount: 3, joined: false, viewerRole: null, challenges: [], createdAt: "2026-12-12T12:00:00.000Z",
});

describe("A clubs list with more than one page", () => {
  it("adds the next page, keeps the list when that fails, and shows no club twice", async () => {
    let fail = true;
    mockSocialFetch({ clubsGet: (url) => {
      if (!url.includes("after=x")) return Response.json({ clubs: [club("Tempo Crew")], next: "x" });
      if (fail) return Response.json({ error: "social_unavailable" }, { status: 503 });
      return Response.json({ clubs: [club("Tempo Crew"), club("Lift Crew")], next: null });
    } });
    render(<ClubsPanel viewerHandle="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more clubs" }));
    const retry = await screen.findByRole("button", { name: "Could not load more. Try again" });
    expect(screen.getByRole("heading", { name: "Tempo Crew" })).toBeTruthy();
    fail = false;
    fireEvent.click(retry);
    await screen.findByRole("heading", { name: "Lift Crew" });
    expect(screen.getAllByRole("heading", { name: "Tempo Crew" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("drops a next page asked for before the filter was left and picked again", async () => {
    let answer: (r: Response) => void = () => {};
    mockSocialFetch({ clubsGet: (url) => {
      if (url.includes("after=x")) return new Promise<Response>((resolve) => { answer = resolve; });
      return Response.json({ clubs: [club("Tempo Crew")], next: "x" });
    } });
    render(<ClubsPanel viewerHandle="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more clubs" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Running" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "All" })); });
    await act(async () => answer(Response.json({ clubs: [club("Lift Crew")], next: null })));
    expect(screen.queryByRole("heading", { name: "Lift Crew" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show more clubs" })).toBeTruthy();
  });

  it.each([["lands", 200], ["fails", 503]])(
    "drops an older next page that arrives while the list is being loaded again, which then %s", async (_how, status) => {
      let answer: (r: Response) => void = () => {};
      let reload: (r: Response) => void = () => {};
      let replacing = false;
      mockSocialFetch({ clubsGet: (url) => {
        if (url.includes("after=x")) return new Promise<Response>((resolve) => { answer = resolve; });
        if (replacing) return new Promise<Response>((resolve) => { reload = resolve; });
        return Response.json({ clubs: [club("Tempo Crew")], next: "x" });
      } });
      render(<ClubsPanel viewerHandle="me" />);
      fireEvent.click(await screen.findByRole("button", { name: "Show more clubs" }));
      replacing = true;
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Running" })); });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "All" })); });
      await act(async () => answer(Response.json({ clubs: [club("Lift Crew")], next: null })));
      expect(screen.queryByRole("heading", { name: "Lift Crew" })).toBeNull();
      await act(async () => reload(Response.json({ clubs: [club("Swim Crew")], next: null }, { status })));
      expect(screen.queryByRole("heading", { name: "Lift Crew" })).toBeNull();
    });
});
