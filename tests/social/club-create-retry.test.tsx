// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ClubsPanel from "@/components/social/ClubsPanel";
import { createClubChallenge } from "@/components/social/social-client";
import type { SocialClubView } from "@/lib/social/types";
import { mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const club = (id: string, name: string): SocialClubView => ({
  id, slug: id, name, description: "", focus: "hybrid", creatorHandle: "me", creatorDisplayName: "Me",
  memberCount: 1, joined: true, viewerRole: "owner", challenges: [], createdAt: "2026-12-12T12:00:00.000Z",
});

describe("Create club after a failed answer", () => {
  it("sends the same request again for the same draft and a new one for a new club", async () => {
    const sent: string[] = [];
    let fail = true;
    mockSocialFetch({ clubsPost: (body) => {
      sent.push(String(body.requestId));
      return fail ? Response.json({ error: "social_unavailable" }, { status: 503 }) : Response.json({ club: club(`club-${sent.length}`, String(body.name)) }, { status: 201 });
    } });
    render(<ClubsPanel viewerHandle="me" />);
    const create = async (name: string) => {
      if (!screen.queryByLabelText("Club name")) fireEvent.click(await screen.findByRole("button", { name: "New club" }));
      fireEvent.change(screen.getByLabelText("Club name"), { target: { value: name } });
      fireEvent.click(await screen.findByRole("button", { name: "Create club" }));
    };

    await create("Tempo Crew");
    await screen.findByRole("alert");
    fail = false;
    await create("Tempo Crew");
    await screen.findByRole("heading", { name: "Tempo Crew" });
    await create("Lift Crew");
    await screen.findByRole("heading", { name: "Lift Crew" });
    // The first Tempo Crew is saved, so this one is meant to be a second club.
    await create("Tempo Crew");
    await vi.waitFor(() => expect(screen.getAllByRole("heading", { name: "Tempo Crew" })).toHaveLength(2));

    expect(sent).toHaveLength(4);
    expect(sent[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]).toBe(sent[0]);
    expect(new Set(sent).size).toBe(3);
  });

  it("sends the same request again for the same challenge", async () => {
    const sent: unknown[] = [];
    mockSocialFetch({ clubsPost: (body) => { sent.push(body.requestId); return Response.json({ error: "social_unavailable" }, { status: 503 }); } });
    const draft = { clubId: "c1", title: "Ten runs", metricKind: "sessions" as const, startsOn: "2026-12-12", endsOn: "2026-12-26" };
    await expect(createClubChallenge(draft)).rejects.toThrow();
    await expect(createClubChallenge(draft)).rejects.toThrow();
    expect(sent[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]).toBe(sent[0]);
  });

  it("waits for a slow safety check", async () => {
    let answer: (r: Response) => void = () => {};
    mockSocialFetch({ clubsPost: () => new Promise<Response>((resolve) => { answer = resolve; }) });
    render(<ClubsPanel viewerHandle="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "New club" }));
    fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Slow Crew" } });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Create club" }));
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(screen.queryByRole("alert")).toBeNull();
      answer(Response.json({ club: club("slow", "Slow Crew") }, { status: 201 }));
      await act(() => vi.advanceTimersByTimeAsync(0));
    } finally { vi.useRealTimers(); }
    await screen.findByRole("heading", { name: "Slow Crew" });
  });
});
