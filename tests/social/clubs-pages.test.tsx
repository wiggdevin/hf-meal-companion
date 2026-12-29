// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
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
      if (!url.includes("offset=100")) return Response.json({ clubs: [club("Tempo Crew")], nextOffset: 100 });
      if (fail) return Response.json({ error: "social_unavailable" }, { status: 503 });
      return Response.json({ clubs: [club("Tempo Crew"), club("Lift Crew")], nextOffset: null });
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
});
