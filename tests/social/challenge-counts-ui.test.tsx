// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ClubPage from "@/components/social/ClubPage";
import ClubsPanel from "@/components/social/ClubsPanel";
import type { SocialChallengeView, SocialClubView } from "@/lib/social/types";
import { useState } from "react";
import { makeClub, mockSocialFetch, setupSocialUi, type FetchHandlers } from "./_ui-harness";

setupSocialUi();

const BASE = makeClub().challenges[0];
const counted = (over: Partial<SocialChallengeView> = {}): SocialChallengeView =>
  ({ ...BASE, title: "Ten runs", target: 10, joined: true, startsOn: "2026-12-10", endsOn: "2026-12-16", done: 4, shown: false, showKey: "key-1", othersShown: 0, ...over });
const ALONE = "Only you see your count. If you show it, everyone in this challenge sees it with your name, also who joins later.";
const SEEN = "The others in this challenge see your count and your name.", UNSURE = "That may not have been saved. The others may see your count.";

/** The page of a club that holds this challenge, the way the workspace keeps it. */
function open(challenge: SocialChallengeView, answers: FetchHandlers["clubsPost"][] = [], more: FetchHandlers = {}) {
  const bodies: Record<string, unknown>[] = [];
  mockSocialFetch({ clubsPost: (body) => { bodies[bodies.length] = body; return answers[bodies.length - 1]!(body); }, ...more });
  function Held() {
    const [club, setClub] = useState<SocialClubView>(makeClub({ joined: true, viewerRole: "member", challenges: [challenge] }));
    return <ClubPage slug={club.slug} club={club} members={[]} viewerHandle="me" onBack={vi.fn()} onChange={(_, fn) => setClub(fn)}
      onMembership={vi.fn()} onOpenPerson={vi.fn()} onReport={vi.fn()} />;
  }
  render(<Held />);
  return bodies;
}
const NOTE = "A challenge counts the workouts you log in JADOS. Workouts from Apple Health are not counted.";

it("says how far the viewer is, and that nobody else sees it", () => {
  open(counted());
  expect(screen.getByText("You: 4 of 10 workouts")).toBeTruthy();
  const bar = screen.getByRole("progressbar", { name: "Your count in Ten runs" });
  expect([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuemax"), bar.getAttribute("aria-valuetext")]).toEqual(["4", "10", "4 of 10 workouts"]);
  expect((bar.firstElementChild as HTMLElement).style.width).toBe("40%");
  expect(screen.getByText(ALONE)).toBeTruthy();
  expect(screen.queryByText("Goal reached")).toBeNull();
  expect(screen.getByText(NOTE)).toBeTruthy();
});

it("has no bar without a goal, and names one of a thing", () => {
  open(counted({ done: 1, target: null }));
  expect(screen.getByText("You: 1 workout")).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("stops the bar at the goal and says that it is reached", () => {
  open(counted({ done: 12.5, metricKind: "distance_km" }));
  expect(screen.getByText("You: 12.5 of 10 km")).toBeTruthy();
  expect(screen.getByText("Goal reached")).toBeTruthy();
  expect((screen.getByRole("progressbar").firstElementChild as HTMLElement).style.width).toBe("100%");
});

it("shows the count to the others when asked, and hides it again", async () => {
  const bodies = open(counted(), [() => Response.json({ ok: true, shown: true, showKey: "key-2" }), () => Response.json({ ok: true, shown: false, showKey: "key-3" }), () => Response.json({ ok: true, shown: true, showKey: "key-4" })]);
  const show = screen.getByRole<HTMLButtonElement>("button", { name: "Show my count in Ten runs" });
  fireEvent.click(show); fireEvent.click(show);
  // It keeps the keyboard while it is saved, and a second tap asks nothing.
  expect([show.disabled, show.getAttribute("aria-disabled")]).toEqual([false, "true"]);
  expect(await screen.findByText(SEEN)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide my count in Ten runs" }));
  expect(await screen.findByText(ALONE)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show my count in Ten runs" }));
  expect(await screen.findByText(SEEN)).toBeTruthy();
  // Each "Show" goes with the key of the choice before it, so one that is late changes nothing.
  const asked = { action: "show_count", challengeId: BASE.id };
  expect(bodies).toEqual([{ ...asked, shown: true, key: "key-1" }, { ...asked, shown: false }, { ...asked, shown: true, key: "key-3" }]);
});

it.each([[false, "Show my count in Ten runs"], [true, "Hide my count in Ten runs"]])("never says that nobody sees the count when a change was not answered (shown: %s)", async (shown, name) => {
  const bodies = open(counted({ shown }), [() => Response.json({ error: "social_unavailable", message: "Could not save that. Try again." }, { status: 503 }), () => Response.json({ ok: true, shown: false })]);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(await screen.findByText("Could not save that. Try again.")).toBeTruthy();
  expect(screen.getByText(UNSURE)).toBeTruthy();
  // Hiding is the way out of the doubt.
  fireEvent.click(screen.getByRole("button", { name: "Hide my count in Ten runs" }));
  expect(await screen.findByText(ALONE)).toBeTruthy();
  expect(bodies[1]).toMatchObject({ shown: false });
});

it("can always be hidden, also when there is nothing to count or it could not be read", () => {
  open(counted({ done: undefined, shown: true, othersShown: 2 }));
  expect(screen.getByRole("button", { name: "Hide my count in Ten runs" })).toBeTruthy();
  expect(screen.queryByText(/^You:|could not be counted|Counts the others show/)).toBeNull();
  cleanup();
  open(counted({ done: null, shown: true }));
  expect(screen.getByText("Your workouts could not be counted right now. Open the club again later.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide my count in Ten runs" })).toBeTruthy();
});

it("reads the counts of the others when the list is opened, and says when it is cut", async () => {
  let reads = 0;
  open(counted({ othersShown: 31 }), [], { clubsGet: (url) => {
    expect(url).toContain(`challenge=${BASE.id}`); reads += 1;
    return reads === 1 ? Response.json({ error: "social_unavailable", message: "Could not count the workouts of this challenge." }, { status: 503 })
      : Response.json({ counts: [{ publicProfileId: "p-9", handle: "rae", displayName: "Rae", done: 6 }], more: true });
  } });
  const list = screen.getByRole("button", { name: /^Counts the others show/ });
  expect([list.textContent, reads]).toEqual(["Counts the others show31", 0]);
  fireEvent.click(list);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(within(await screen.findByRole("list", { name: "Counts in Ten runs" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Rae @rae6 workouts"]);
  expect(screen.getByText("These are the first 30 people who joined.")).toBeTruthy();
});

it("reads an answer of an older server without a goal as no goal", () => {
  open({ ...counted({ joined: false, shown: undefined, done: undefined }), target: undefined as never });
  expect(screen.getByRole("button", { name: "Join challenge Ten runs" })).toBeTruthy();
  expect(document.body.textContent).not.toContain("undefined");
});

it("takes the count away with the challenge", async () => {
  open(counted({ shown: true }), [() => Response.json({ ok: true })]);
  fireEvent.click(screen.getByRole("button", { name: "Leave challenge Ten runs" }));
  await waitFor(() => expect(screen.queryByText("You: 4 of 10 workouts")).toBeNull());
  expect(screen.getByRole("button", { name: "Join challenge Ten runs" })).toBeTruthy();
});

it("offers a goal that fits the metric when a challenge is started", async () => {
  const bodies = open(counted(), [(body) => Response.json({ challenge: counted({ done: 0, id: "new", title: String(body.title), target: 42.2, metricKind: "distance_km" }) }, { status: 201 })]);
  fireEvent.click(screen.getByRole("button", { name: "+ Start a challenge" }));
  fireEvent.change(screen.getByLabelText("Challenge title"), { target: { value: "A marathon in parts" } });
  const goal = screen.getByLabelText<HTMLInputElement>("Goal (optional)");
  expect([goal.step, screen.getByText("How many workouts each person aims for.") !== null]).toEqual(["1", true]);
  fireEvent.click(screen.getByRole("button", { name: "Distance (km)" }));
  expect([goal.step, screen.getByText("How many km each person aims for.") !== null]).toEqual(["0.1", true]);
  fireEvent.change(goal, { target: { value: "42.2" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create challenge" })); });
  expect(await screen.findByText("You: 0 of 42.2 km")).toBeTruthy();
  expect(bodies[0]).toMatchObject({ action: "create_challenge", metricKind: "distance_km", target: 42.2 });
});

it("leads from the list of clubs to the count, and shows none to who is not in the challenge", async () => {
  const club = makeClub({ joined: true, challenges: [counted({ done: undefined }), counted({ id: "other", title: "Other", joined: false, done: undefined, shown: undefined })] });
  mockSocialFetch({ clubsGet: () => Response.json({ clubs: [club], next: null }) });
  const onOpenClub = vi.fn();
  render(<ClubsPanel viewerHandle="me" onOpenClub={onOpenClub} />);
  fireEvent.click(await screen.findByRole("button", { name: "See your count in Ten runs" }));
  expect(onOpenClub).toHaveBeenCalledWith(club);
  expect(screen.queryByRole("button", { name: "See your count in Other" })).toBeNull();
  expect(screen.queryByText(/^You:/)).toBeNull();
});
