// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ClubsPanel from "@/components/social/ClubsPanel";
import type { SocialClubView } from "@/lib/social/types";
import { mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const club = (name: string): SocialClubView => ({
  id: name, slug: name, name, description: "", focus: "running", creatorHandle: "ana", creatorDisplayName: "Ana",
  memberCount: 3, joined: false, viewerRole: null, challenges: [], createdAt: "2026-12-12T12:00:00.000Z",
});
const down = () => Response.json({ error: "social_unavailable" }, { status: 503 });

describe("Clubs that could not be loaded", () => {
  it("offers Try again and does not say that no club matches", async () => {
    let answer = down;
    mockSocialFetch({ clubsGet: () => answer() });
    render(<ClubsPanel viewerHandle="me" />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/No clubs match/)).toBeNull();

    answer = () => Response.json({ clubs: [club("Tempo Crew")] });
    fireEvent.click(retry);
    await screen.findByRole("heading", { name: "Tempo Crew" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not show the clubs of the filter before it", async () => {
    let answer = () => Response.json({ clubs: [club("Tempo Crew")] });
    mockSocialFetch({ clubsGet: () => answer() });
    render(<ClubsPanel viewerHandle="me" />);
    await screen.findByRole("heading", { name: "Tempo Crew" });

    answer = down;
    fireEvent.click(screen.getByRole("button", { name: "Strength" }));
    await screen.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Tempo Crew" })).toBeNull());
  });

  it("loads the list again after a club was created", async () => {
    let answer = down;
    mockSocialFetch({ clubsGet: () => answer(), clubsPost: () => Response.json({ club: club("Lift Crew") }, { status: 201 }) });
    render(<ClubsPanel viewerHandle="me" />);
    await screen.findByRole("button", { name: "Try again" });
    answer = () => Response.json({ clubs: [club("Lift Crew"), club("Tempo Crew")] });
    fireEvent.click(screen.getByRole("button", { name: "New club" }));
    fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Lift Crew" } });
    fireEvent.click(screen.getByRole("button", { name: "Create club" }));
    await screen.findByRole("heading", { name: "Tempo Crew" });
    expect(screen.getAllByRole("heading", { name: "Lift Crew" })).toHaveLength(1);
  });

  it("names the club that was created while the list still cannot load", async () => {
    mockSocialFetch({ clubsGet: down, clubsPost: () => Response.json({ club: club("Lift Crew") }, { status: 201 }) });
    render(<ClubsPanel viewerHandle="me" />);
    await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(screen.getByRole("button", { name: "New club" }));
    fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Lift Crew" } });
    fireEvent.click(screen.getByRole("button", { name: "Create club" }));
    await screen.findByText("Created Lift Crew.");
    await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("Created Lift Crew.")).toBeTruthy();
  });
});
