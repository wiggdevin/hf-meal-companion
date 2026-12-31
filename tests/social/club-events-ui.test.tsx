// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ClubEvents from "@/components/social/ClubEvents";
import ClubPage from "@/components/social/ClubPage";
import type { ClubEventView, SocialClubView } from "@/lib/social/types";
import { makeClub, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z"), toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

const RUN: ClubEventView = { id: "e-1", title: "Easy run", place: "North gate", note: "Slow pace", startsAt: "2026-12-26T14:00:00.000Z", timeZone: "America/Chicago",
  hostHandle: "rae", cancelled: false, going: false, goingCount: 2, with: [], mine: false, canCancel: false };
const failed = () => Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 });

/** The page of a club with these events, the way the workspace keeps it. */
function open(events: ClubEventView[] | null, answers: ((body: Record<string, unknown>) => Response)[] = [], over: Partial<SocialClubView> = {}) {
  const bodies: Record<string, unknown>[] = [], onDoubt = vi.fn();
  mockSocialFetch({ clubsPost: (body) => { bodies[bodies.length] = body; return answers[bodies.length - 1](body); } });
  function Held() {
    const [club, setClub] = useState<SocialClubView>(makeClub({ joined: true, viewerRole: "member", challenges: [], events, ...over }));
    return <ClubPage slug={club.slug} club={club} members={[]} viewerHandle="me" onBack={vi.fn()} onChange={(_, fn) => setClub(fn)}
      onMembership={vi.fn()} onDoubt={onDoubt} onOpenPerson={vi.fn()} onReport={vi.fn()} />;
  }
  render(<Held />);
  return { bodies, onDoubt };
}
const section = () => screen.getByRole("region", { name: "Events" });

it("says when by a clock at the place, where, who planned it and how many go", () => {
  open([RUN]);
  const text = section().textContent!;
  // 14:00 UTC is 8:00 in Chicago. The zone is named when this phone is in another one.
  expect(text).toMatch(/Sat, Dec 26,? (at )?8:00\sAM (CST|GMT-6)/);
  for (const part of ["Easy run", "North gate", "Slow pace", "Planned by @rae · 2 going"]) expect(text).toContain(part);
  expect(text).toContain("Members of this club see the time and the place. People who go see each other's names.");
  expect(screen.queryByRole("button", { name: "Cancel event: Easy run" })).toBeNull();
});

it("names the year of an event that is not in this one, and leaves out the zone of this phone", () => {
  open([{ ...RUN, startsAt: "2027-06-15T12:00:00.000Z", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }]);
  expect(section().querySelector("time")!.textContent).toMatch(/Jun 15, 2027,? (at )?\d+:00\s[AP]M$/);
});

it("shows the time of this phone when it does not know the zone", () => {
  open([{ ...RUN, startsAt: "2026-06-15T12:30:00.000Z", timeZone: "Mars/Base" }]);
  expect(section().querySelector("time")!.textContent).toMatch(/Jun 15,? (at )?\d+:30\s[AP]M$/);
});

it("says that there can be more when the list is full of events that take place", () => {
  const many = (n: number, over: Partial<ClubEventView> = {}) => Array.from({ length: n }, (_, k) => ({ ...RUN, id: `e-${k}-${over.cancelled}`, ...over }));
  open([...many(29), ...many(3, { cancelled: true })]);
  expect(section().textContent).not.toContain("Later events");
  cleanup();
  open(many(30));
  expect(section().textContent).toContain("Later events show up here when these are over.");
});

it("lets a member go, shows who else goes, and lets them drop out", async () => {
  const { bodies } = open([RUN], [() => Response.json({ event: { ...RUN, going: true, goingCount: 3, with: ["Rae", "Sam"] } }), () => Response.json({ ok: true })]);
  fireEvent.click(screen.getByRole("button", { name: "I'll go: Easy run" }));
  expect(await screen.findByText("Going with you: Rae, Sam")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "I can't go: Easy run" }));
  await screen.findByRole("button", { name: "I'll go: Easy run" });
  expect(section().textContent).toContain("2 going");
  expect(screen.queryByText(/Going with you/)).toBeNull();
  expect(bodies).toEqual([{ action: "join_event", eventId: "e-1" }, { action: "leave_event", eventId: "e-1" }]);
});

it("reads the club again when a change was not answered, because the others may see the name by now", async () => {
  const { onDoubt } = open([RUN], [failed]);
  fireEvent.click(screen.getByRole("button", { name: "I'll go: Easy run" }));
  expect(await within(section()).findByText("Community is not available right now.")).toBeTruthy();
  expect(onDoubt).toHaveBeenCalledTimes(1);
});

it("asks before it calls an event off, and then says so", async () => {
  const mine = { ...RUN, mine: true, going: true, canCancel: true };
  const { bodies } = open([mine], [failed, () => Response.json({ event: { ...mine, cancelled: true, canCancel: false } })]);
  expect(screen.queryByRole("button", { name: /I can't go/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  expect(bodies).toEqual([]);
  const focused = () => document.activeElement;
  expect(focused()).toBe(screen.getByRole("button", { name: "Yes, cancel it" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  const list = section().querySelector("[tabindex='-1']");
  expect(focused()).toBe(list);
  fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
  // It failed, so the event still stands and the question stays open.
  expect(await within(section()).findByText("Community is not available right now.")).toBeTruthy();
  expect(screen.queryByText("Cancelled")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
  expect(await screen.findByText("Cancelled")).toBeTruthy();
  expect(within(section()).queryByRole("button", { name: /Easy run/ })).toBeNull();
  expect(focused()).toBe(list);
});

it("gives the keyboard to the list in the same moment as the answer shows", async () => {
  const mine = { ...RUN, mine: true, going: true, canCancel: true };
  open([mine], [() => Response.json({ event: { ...mine, cancelled: true, canCancel: false } })]);
  const list = section().querySelector("[tabindex='-1']");
  fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  // Runs right after each change of the page, before anything that waits for a later moment.
  let first: Element | null | undefined;
  const watch = new MutationObserver(() => { if (first === undefined && screen.queryByText("Cancelled")) first = document.activeElement; });
  watch.observe(document.body, { childList: true, subtree: true });
  fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
  await screen.findByText("Cancelled");
  watch.disconnect();
  expect(first).toBe(list);
});

it("closes the question when the event is off by now, and leaves the keyboard where the person has moved on to", () => {
  const mine = { ...RUN, mine: true, going: true, canCancel: true }, off = { ...mine, cancelled: true, canCancel: false };
  const props = { clubId: "c", busy: false, error: null, onErrorSeen: vi.fn(), onCreate: vi.fn(), onGo: vi.fn(), onCancel: vi.fn(), onReport: vi.fn() };
  const { rerender } = render(<ClubEvents {...props} events={[mine]} />);
  const ask = () => fireEvent.click(screen.getByRole("button", { name: "Cancel event: Easy run" }));
  ask();
  rerender(<ClubEvents {...props} events={[off]} />);
  expect(document.activeElement).toBe(section().querySelector("[tabindex='-1']"));

  rerender(<ClubEvents {...props} events={[mine]} />);
  expect(screen.queryByRole("button", { name: "Yes, cancel it" })).toBeNull();
  ask();
  fireEvent.click(screen.getByRole("button", { name: "+ Plan an event" }));
  screen.getByLabelText("What").focus();
  rerender(<ClubEvents {...props} events={null} />);
  expect(document.activeElement).toBe(screen.getByLabelText("What"));
});

it("plans an event with the zone of the phone, warns about the place, and keeps the text when it is refused", async () => {
  const { bodies, onDoubt } = open([RUN], [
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
  // It can be saved all the same when an answer is lost, so the club is read again.
  expect(onDoubt).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText<HTMLInputElement>("What").value).toBe("Lift together");
  await act(async () => { fireEvent.submit(submit().closest("form")!); });
  await waitFor(() => expect(screen.queryByLabelText("What")).toBeNull());
  expect(within(section()).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Lift together", "Easy run"]);
  expect(document.activeElement).toBe(section().querySelector("[tabindex='-1']"));
  expect(onDoubt).toHaveBeenCalledTimes(1);
  expect(bodies[1]).toMatchObject({ action: "create_event", title: "Lift together", place: "City gym", startsAt: new Date("2026-12-25T10:00").toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, requestId: bodies[0].requestId });
});

it("has no events part for who is not in the club, and says so when nothing is planned", () => {
  open([], [], { joined: false, viewerRole: null, events: undefined });
  expect(screen.queryByRole("region", { name: "Events" })).toBeNull();
});
it("says when the events could not be read, and reads them again when a member plans one", async () => {
  const { onDoubt } = open(null, [() => Response.json({ event: { ...RUN, id: "e-2", mine: true } }, { status: 201 })]);
  expect(section().textContent).toContain("The events could not be loaded right now. Open the club again later.");
  expect(section().textContent).not.toContain("Nothing is planned yet.");
  fireEvent.click(screen.getByRole("button", { name: "+ Plan an event" }));
  for (const [label, value] of [["What", "Swim"], ["Where", "City pool"], ["When", "2026-12-25T10:00"]]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  await act(async () => { fireEvent.submit(screen.getByLabelText("What").closest("form")!); });
  await waitFor(() => expect(onDoubt).toHaveBeenCalledTimes(1));
  // This one event alone would read as if nothing else is planned.
  expect(within(section()).queryByRole("heading", { level: 3 })).toBeNull();
});
it("says that nothing is planned yet", () => {
  open([]);
  expect(section().textContent).toContain("Nothing is planned yet.");
});
