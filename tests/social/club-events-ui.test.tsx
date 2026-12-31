// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import ClubPage from "@/components/social/ClubPage";
import type { ClubEventView, SocialClubView } from "@/lib/social/types";
import { makeClub, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const RUN: ClubEventView = { id: "e-1", title: "Easy run", place: "North gate", note: "Slow pace", startsAt: "2026-12-26T14:00:00.000Z", timeZone: "America/Chicago",
  hostHandle: "rae", cancelled: false, going: false, goingCount: 2, with: [], mine: false, canCancel: false };
const failed = () => Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 });

/** The page of a club with these events, the way the workspace keeps it. */
function open(events: ClubEventView[], answers: ((body: Record<string, unknown>) => Response)[] = [], over: Partial<SocialClubView> = {}) {
  const bodies: Record<string, unknown>[] = [];
  mockSocialFetch({ clubsPost: (body) => { bodies[bodies.length] = body; return answers[bodies.length - 1](body); } });
  function Held() {
    const [club, setClub] = useState<SocialClubView>(makeClub({ joined: true, viewerRole: "member", challenges: [], events, ...over }));
    return <ClubPage slug={club.slug} club={club} members={[]} viewerHandle="me" onBack={vi.fn()} onChange={(_, fn) => setClub(fn)}
      onMembership={vi.fn()} onOpenPerson={vi.fn()} onReport={vi.fn()} />;
  }
  render(<Held />);
  return bodies;
}
const section = () => screen.getByRole("region", { name: "Events" });

it("says when by a clock at the place, where, who planned it and how many go", () => {
  open([RUN]);
  const text = section().textContent!;
  // 14:00 UTC is 8:00 in Chicago. The zone is named when this phone is in another one.
  expect(text).toMatch(/Sat, Dec 26,? (at )?8:00\sAM/);
  for (const part of ["Easy run", "North gate", "Slow pace", "Planned by @rae · 2 go"]) expect(text).toContain(part);
  expect(text).toContain("Members of this club see the time and the place. Who goes sees the names of the others who go.");
  expect(screen.queryByRole("button", { name: "Cancel event: Easy run" })).toBeNull();
});

it("lets a member go, shows who else goes, and lets them drop out", async () => {
  const bodies = open([RUN], [() => Response.json({ event: { ...RUN, going: true, goingCount: 3, with: ["Rae", "Sam"] } }), () => Response.json({ ok: true })]);
  fireEvent.click(screen.getByRole("button", { name: "I'll go: Easy run" }));
  expect(await screen.findByText("Going with you: Rae, Sam")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "I can't go: Easy run" }));
  await screen.findByRole("button", { name: "I'll go: Easy run" });
  expect(section().textContent).toContain("2 go");
  expect(screen.queryByText(/Going with you/)).toBeNull();
  expect(bodies).toEqual([{ action: "join_event", eventId: "e-1" }, { action: "leave_event", eventId: "e-1" }]);
});

it("reads the club again when a change was not answered, because the others may see the name by now", async () => {
  const onDoubt = vi.fn();
  mockSocialFetch({ clubsPost: failed });
  render(<ClubPage slug="s" club={makeClub({ joined: true, challenges: [], events: [RUN] })} members={[]} viewerHandle="me" onBack={vi.fn()} onChange={vi.fn()}
    onMembership={vi.fn()} onDoubt={onDoubt} onOpenPerson={vi.fn()} onReport={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "I'll go: Easy run" }));
  expect(await within(section()).findByText("Community is not available right now.")).toBeTruthy();
  expect(onDoubt).toHaveBeenCalledTimes(1);
});

it("asks before it calls an event off, and then says so", async () => {
  const mine = { ...RUN, mine: true, going: true, canCancel: true };
  const bodies = open([mine], [failed, () => Response.json({ event: { ...mine, cancelled: true, canCancel: false } })]);
  expect(screen.queryByRole("button", { name: /I can't go/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  expect(bodies).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
  // It failed, so the event still stands and the question stays open.
  expect(await within(section()).findByText("Community is not available right now.")).toBeTruthy();
  expect(screen.queryByText("Cancelled")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
  expect(await screen.findByText("Cancelled")).toBeTruthy();
  expect(within(section()).queryByRole("button", { name: /Easy run/ })).toBeNull();
});

it("plans an event with the zone of the phone, warns about the place, and keeps the text when it is refused", async () => {
  const bodies = open([RUN], [
    () => Response.json({ error: "moderation_failed", message: "This text does not fit Community." }, { status: 422 }),
    (body) => Response.json({ event: { ...RUN, id: "e-2", title: String(body.title), startsAt: "2026-12-25T10:00:00.000Z", mine: true, going: true, goingCount: 1, canCancel: true } }, { status: 201 }),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "+ Plan an event" }));
  expect(screen.getByText("Choose a public place, never a home address. Anyone in Community can join this club and read it.")).toBeTruthy();
  const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: "Plan event" });
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type("What", "Lift together"); type("Where", "City gym");
  expect(submit().disabled).toBe(true);
  type("When", "2026-12-25T10:00");
  await act(async () => { fireEvent.submit(submit().closest("form")!); });
  expect(await within(section()).findByText("This text does not fit Community.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("What").value).toBe("Lift together");
  await act(async () => { fireEvent.submit(submit().closest("form")!); });
  await waitFor(() => expect(screen.queryByLabelText("What")).toBeNull());
  expect(within(section()).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Lift together", "Easy run"]);
  expect(bodies[1]).toMatchObject({ action: "create_event", title: "Lift together", place: "City gym", startsAt: new Date("2026-12-25T10:00").toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, requestId: bodies[0].requestId });
});

it("has no events part for who is not in the club, and says so when nothing is planned", () => {
  open([], [], { joined: false, viewerRole: null, events: undefined });
  expect(screen.queryByRole("region", { name: "Events" })).toBeNull();
});
it("says when the events could not be read, and still lets a member plan one", () => {
  open([], [], { events: null });
  expect(section().textContent).toContain("The events could not be loaded right now. Open the club again later.");
  expect(section().textContent).not.toContain("Nothing is planned yet.");
  expect(screen.getByRole("button", { name: "+ Plan an event" })).toBeTruthy();
});
it("says that nothing is planned yet", () => {
  open([]);
  expect(section().textContent).toContain("Nothing is planned yet.");
});
