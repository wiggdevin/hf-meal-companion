// @vitest-environment jsdom
/** Coach voice notes on the real Train screen: hearing one, starting its lift, joining by invite, recording and sending. */
import { inspect } from "node:util";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachSheets } from "@/components/training/coach/CoachCorner";
import type { MicHandlers } from "@/lib/capture-mic";
import { accountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { CoachAction, CoachNote } from "@/lib/training/coach-notes";
import { coachRoom } from "@/lib/training/coach-room";
import { dropInvite, heldInvite, holdInvite } from "@/lib/training/held-invite";
import { LINK_1, LINK_2, NOTE_2, noteOf, speaker, useFakeAudio } from "@/tests/fixtures/jados-health/fake-audio";
import { OTHER_USER } from "@/tests/fixtures/jados-health/training";
import { button, chooseExercise, coach, gone, lift, openTrain, reopen, sees, setUpScreen, signal, tap, type } from "@/tests/fixtures/jados-health/training-screen";

const mic = vi.hoisted(() => ({ on: null as MicHandlers | null, stop: vi.fn(), cancel: vi.fn(), refuse: false, allowed: null as Promise<void> | null }));
vi.mock("@/lib/capture-mic", async (original) => ({ ...await original<typeof import("@/lib/capture-mic")>(),
  openMicRecorder: vi.fn(async (on: MicHandlers) => {
    if (mic.refuse) { on.onFailure("permission-denied", ""); return null; }
    await mic.allowed; mic.on = on; return { mimeType: "audio/mp4", stop: mic.stop, cancel: mic.cancel };
  }) }));
setUpScreen();
const TOKEN = "A".repeat(43);
const today = (over: Partial<CoachNote> = {}) => noteOf({ day: todayIso(), ...over });
const client = (id: string, label: string, active = true) => ({ id, label, active, expiresAt: "2030-01-01T00:00:00Z" });
const asked = (action: string) => coach.asked.filter((a) => a.action === action);
const noBtn = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const dialog = () => screen.findByRole("dialog");
beforeEach(() => { useFakeAudio(); mic.on = null; mic.refuse = false; mic.allowed = null; mic.stop.mockReset(); mic.cancel.mockReset(); window.history.replaceState(null, "", "/train"); });

describe("the keyboard's place in coach notes", () => {
  const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
  const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); fireEvent.click(b); };
  const lands = (name: string) => waitFor(() => expect(at()).toBe(name));
  it("is on Stop once the microphone is open, also at a second try, and on the line that says the note is sent", async () => {
    coach.feed.clients = [client(LINK_1, "Ben")]; await openTrain(); await tap("Record it"); await press("Start recording"); await lands("Stop and listen");
    act(() => mic.on!.onFailure("unsupported", "")); await press("Try again"); await lands("Stop and listen");
    act(() => mic.on!.onElapsed?.(9)); act(() => mic.on!.onClip(new Blob(["s"], { type: "audio/mp4" })));
    coach.answer = (a) => Response.json(a.action === "sign" ? { uploadUrl: null } : { ok: true }); await press("Send to Ben"); await lands("Your note is waiting at the top of their Train page.");
  });
  it("stays where the person went while the microphone was asked for", async () => {
    let allow = () => {}; mic.allowed = new Promise((r) => { allow = r; });
    coach.feed.clients = [client(LINK_1, "Ben")]; await openTrain(); await tap("Record it"); await press("Start recording"); (await button("Close")).focus();
    await act(async () => { allow(); }); await waitFor(async () => expect(await button("Stop and listen")).toHaveProperty("disabled", false)); expect(at()).toBe("Close");
  });
  it("goes on to Done when an invite is taken", async () => {
    window.history.replaceState(null, "", `/train?coach=${TOKEN}`); coach.answer = () => Response.json({ coachName: "Ada", accepted: false });
    await openTrain(); await press("Let Ada coach me"); await lands("Done");
  });
  it("goes to the title of the list a person was taken off, and to the first list when a list went with its last note", async () => {
    coach.feed.clients = [client(LINK_1, "Ben"), client(LINK_2, "Cleo")]; coach.feed.notes = [today({ id: NOTE_2, mine: true, to: "Ben" })]; await openTrain(); await tap(/^Voice coaching/);
    await press(/^Delete /); coach.feed = { ...coach.feed, notes: [] }; await press("Delete"); await lands("Your coaches");
    await press("End Ben"); coach.feed = { ...coach.feed, clients: [client(LINK_2, "Cleo")] }; await press("End"); await lands("People you coach");
  });
  it("goes to the button that adds more when the lifts of the last note are taken over", async () => {
    coach.feed.clients = [client(LINK_1, "Ben")]; coach.feed.notes = [noteOf({ mine: true, day: "2020-01-01" })]; await openTrain(); await tap("Record it");
    await press("Same lifts as last note"); await lands("Add another lift");
  });
  it("goes to Start recording when that fills the note, and to the button that adds more once one is removed", async () => {
    coach.feed.clients = [client(LINK_1, "Ben")]; await openTrain();
    coach.feed.notes = [noteOf({ mine: true, day: "2020-01-01", items: Array.from({ length: 8 }, (_, i) => ({ name: `Lift ${i}`, at: null, cue: null })) })];
    await reopen(); await tap("Record it"); await press("Same lifts as last note"); await lands("Start recording"); await press("Remove Lift 7"); await lands("Add another lift");
  });
  it("goes to the next set when the coach is paused during a rest", async () => {
    coach.feed.coaches = [{ id: LINK_1, name: "Ada" }]; coach.feed.notes = [today({ words: null })]; await openTrain(); await tap("Start this lift"); await tap("Hear Ada on Squat, 0:20"); await button("Pause Ada");
    await tap("Complete set 1"); await button("Skip rest"); await press("Pause Ada"); await lands("Next: set 2");
  });
  it("goes there too when the coach only left a cue for this lift", async () => {
    coach.feed.coaches = [{ id: LINK_1, name: "Ada" }]; coach.feed.notes = [today({ words: null, items: [{ name: "Squat", at: null, cue: "Chest up" }] })];
    await openTrain(); await tap(/^Play the note/); await button("Pause the note"); await tap("Start this lift"); await press("Pause Ada");
    await waitFor(() => noBtn("Pause Ada")); expect(document.activeElement).not.toBe(document.body);
  });
});
describe("hearing a note", () => {
  beforeEach(() => { coach.feed.coaches = [{ id: LINK_1, name: "Ada" }]; coach.feed.notes = [today({ words: "Take it easy." })]; });
  it("plays today's note, jumps to a lift, and pauses", async () => {
    await openTrain(); await tap("Play the note, 1:00"); await button("Pause the note"); expect(speaker().plays).toBe(1);
    await tap("Play from Squat, 0:10. Knees follow the toes"); await waitFor(() => expect(speaker().currentTime).toBe(10));
    act(() => speaker().reach(35)); expect((await button("Play from Row, 0:30")).getAttribute("aria-current")).toBe("true");
    await tap("Pause the note"); await button("Play the note, 1:00"); expect(speaker().paused).toBe(true);
  });
  it("starts the lift it is about, and is one tap away on each movement it covers", async () => {
    await openTrain(); await tap("Start this lift"); await tap("Hear Ada on Squat, 0:20"); await sees("Knees follow the toes");
    await waitFor(() => expect([speaker().currentTime, speaker().paused]).toEqual([10, false]));
    await tap("Pause Ada"); await button("Hear Ada on Squat, 0:20"); noBtn("Play the note, 1:00");
  });
  it("can still be stopped after the movement changed, and says nothing about a lift it does not cover", async () => {
    await openTrain(); await tap("Start this lift"); await tap("Hear Ada on Squat, 0:20"); await button("Pause Ada");
    await tap("Switch or add exercise"); await chooseExercise("Deadlift"); await tap("Pause Ada"); await waitFor(() => { noBtn("Pause Ada"); noBtn(/^Hear Ada/); });
  });
  it("shows an older note in the list only", async () => {
    coach.feed.notes = [noteOf({ day: "2020-01-01", createdAt: "2020-01-01T08:00:00Z" })]; await openTrain(); await sees("Coached by Ada"); noBtn("Play the note, 1:00");
    await tap(/^Voice coaching/);
    // A true modal outside the page: a plain `open` block would have no backdrop, no Escape and no focus trap.
    expect((await dialog()).dataset.modal).toBe("true"); expect((await dialog()).parentElement).toBe(document.body);
    expect(within(await dialog()).getByRole("button", { name: /^Play Lower body, steady/ })).toBeTruthy();
  });
  it("ends coaching only after asking", async () => {
    await openTrain(); await tap(/^Voice coaching/); await tap("End Ada"); await sees(/no longer hear their notes/); expect(asked("end")).toEqual([]);
    coach.feed = { clients: [], coaches: [], notes: [] }; await tap("End"); await sees(/Nobody coaches you by voice yet/); expect(asked("end")).toEqual([{ action: "end", id: LINK_1 }]);
  });
  it("lets go of a coach's notes the moment coaching ends, though the server still lists them", async () => {
    await openTrain(); await tap(/^Voice coaching/); await tap("End Ada"); await tap("End"); await sees(/Nobody coaches you by voice yet/); await tap("Close"); await gone("Play the note, 1:00");
  });
});

describe("nobody to hear", () => {
  it("adds one quiet row to Train, and nothing to a live lift", async () => {
    await lift(); expect(document.querySelector(".voice-stage, .voice-card")).toBeNull();
  });
  it("says so without a connection, and loads by itself when it is back", async () => {
    await signal("offline"); await openTrain(); await tap(/^Voice coaching/); await sees(/could not be loaded/); expect((await dialog()).textContent).toContain("Try again");
    await signal("online"); await sees(/Nobody coaches you/);
  });
});

describe("an invite", () => {
  it("opens from its link, says what the coach sees, and joins only on the button", async () => {
    window.history.replaceState(null, "", `/train?coach=${TOKEN}&x=1`); coach.answer = () => Response.json({ coachName: "Ada", accepted: false });
    await openTrain(); await sees("Ada wants to coach you by voice"); await sees(/only whether you listened/);
    expect([window.location.search, asked("accept").length]).toEqual(["?x=1", 0]);
    await tap("Let Ada coach me"); await sees("Connected with Ada."); expect(asked("accept")).toEqual([{ action: "accept", token: TOKEN }]);
  });
  it("says when it can't be used, and can be pasted", async () => {
    coach.answer = () => Response.json({ error: "invite_unusable" }, { status: 410 }); await openTrain(); await tap(/^Voice coaching/);
    await screen.findByLabelText("Paste an invite link"); type("Paste an invite link", "hello"); await tap("Open the invite"); await sees("That is not a complete invite link.");
    type("Paste an invite link", `https://x.test/train?coach=${TOKEN}`); await tap("Open the invite"); await sees(/expired or was already used/); noBtn(/coach me$/);
  });
  it("says so when a second invite comes from a coach they already have", async () => {
    window.history.replaceState(null, "", `/train?coach=${TOKEN}`);
    coach.answer = (a) => a.action === "look" ? Response.json({ coachName: "Ada", accepted: false }) : Response.json({ error: "conflict" }, { status: 409 });
    await openTrain(); await tap("Let Ada coach me"); await sees("You are already connected with this coach.");
  });
  it("is made by the coach, who sends the link themselves", async () => {
    coach.answer = () => Response.json({ token: TOKEN }); await openTrain(); await tap(/^Voice coaching/); await tap("Invite someone");
    type("Your name, as they will see it", " Ada "); type("Their name, for your list", "Ben"); await tap("Make the link");
    await sees(`${window.location.origin}/train?coach=${TOKEN}`); expect(asked("invite")).toEqual([{ action: "invite", coachName: "Ada", clientLabel: "Ben" }]);
  });
});

describe("an invite that was opened before the account was set up", () => {
  const h = () => accountHandle(), kept = () => heldInvite(h()), again = async () => { cleanup(); coachRoom(h()).show(null); await openTrain(); };
  const look = () => Response.json({ coachName: "Ada", accepted: false }), refuse = (error: string, status: number) => Response.json({ error }, { status });
  const nothing = async () => { await button("Start lift"); await act(async () => {}); expect(screen.queryByRole("dialog")).toBeNull(); };
  const said = vi.fn(); // The code is in no line of the console, whatever the answer.
  beforeEach(() => { holdInvite(h(), TOKEN); coach.answer = look; said.mockReset(); for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(said); });
  afterEach(() => { vi.restoreAllMocks(); expect(inspect(said.mock.calls, { depth: 9 })).not.toContain(TOKEN); });
  it("is asked on the first visit to Train, joins only on the button, and is gone then", async () => {
    await openTrain(); await sees("Ada wants to coach you by voice"); expect([asked("accept"), kept()]).toEqual([[], TOKEN]);
    await tap("Let Ada coach me"); await sees("Connected with Ada."); expect([asked("accept").length, kept()]).toEqual([1, null]);
    await again(); await nothing();
  });
  it("is gone after Not now, and asked again when the sheet was only closed", async () => {
    await openTrain(); await sees("Ada wants to coach you by voice"); await tap("Close"); await nothing(); expect(kept()).toBe(TOKEN);
    await again(); await tap("Not now"); await nothing(); expect(kept()).toBeNull(); await again(); await nothing(); expect(asked("accept")).toEqual([]);
  });
  it.each([["invite_unusable", 404], ["own_invite", 409]])("is gone once the server refuses it with %s", async (code, status) => {
    coach.answer = () => refuse(code, status); await openTrain(); await screen.findByRole("alert"); expect(kept()).toBeNull(); await again(); await nothing();
  });
  it("is gone when the coach is one they already have", async () => {
    coach.answer = (a) => a.action === "look" ? look() : refuse("conflict", 409);
    await openTrain(); await tap("Let Ada coach me"); await sees("You are already connected with this coach."); expect(kept()).toBeNull();
  });
  it("waits for the birth date, and says where to give it", async () => {
    coach.answer = () => refuse("adult_required", 403); await openTrain(); await sees(/Confirm your birth date in Community first/);
    const link = screen.getByRole("link", { name: "Open Community" }); expect(link.getAttribute("href")).toBe("/community");
    link.addEventListener("click", (e) => e.preventDefault()); fireEvent.click(link); await nothing(); expect(kept()).toBe(TOKEN);
    coach.answer = look; await again(); await tap("Let Ada coach me"); await sees("Connected with Ada."); expect(kept()).toBeNull();
  });
  it("does not wait for the birth date of someone who says no", async () => {
    coach.answer = () => refuse("adult_required", 403); await openTrain(); await tap("No, thanks"); await nothing(); expect(kept()).toBeNull();
  });
  it("is shown to its own account only", async () => {
    await reopen("phone", OTHER_USER); await nothing(); expect(coach.asked).toEqual([]);
  });
  it("is asked once a visit, also when the page is drawn again, and never takes the place of a newer link or an open sheet", async () => {
    // Every redraw of Train hands down a new handle of the same account.
    const page = render(<CoachSheets h={h()} />), redraw = async () => { page.rerender(<CoachSheets h={{ ...h() }} />); await act(async () => {}); };
    await tap("Close"); await redraw(); expect(screen.queryByRole("dialog")).toBeNull(); page.unmount();
    const now = "B".repeat(43); window.history.replaceState(null, "", `/train?coach=${now}`); coach.asked = [];
    const next = render(<CoachSheets h={h()} />); await sees("Ada wants to coach you by voice"); next.rerender(<CoachSheets h={{ ...h() }} />); await act(async () => {});
    expect(coach.asked.filter((x) => "token" in x && x.token !== now)).toEqual([]); await button("Let Ada coach me"); next.unmount();
    coachRoom(h()).show({ kind: "coaching" }); render(<CoachSheets h={h()} />); await sees(/Nobody coaches you by voice yet/); expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });
  it("does not leave the button busy when Train is drawn again while the answer is on its way", async () => {
    let answer = (_: Response) => {}; coach.answer = (a) => a.action === "look" ? look() : new Promise((go) => { answer = go; });
    const page = render(<CoachSheets h={h()} />); await tap("Let Ada coach me"); await waitFor(() => expect(asked("accept").length).toBe(1));
    page.rerender(<CoachSheets h={{ ...h() }} />); await act(async () => {});
    await act(async () => { answer(Response.json({ coachName: "Ada" })); }); await sees("Connected with Ada."); await button("Done");
  });
  it("is gone when the answer comes after the sheet was closed, and when they are connected already", async () => {
    let answer = (_: Response) => {}; coach.answer = (a) => a.action === "look" ? look() : new Promise((go) => { answer = go; });
    await openTrain(); await tap("Let Ada coach me"); await waitFor(() => expect(asked("accept").length).toBe(1)); await tap("Close");
    await act(async () => { answer(Response.json({ coachName: "Ada" })); }); await waitFor(() => expect(kept()).toBeNull());
    holdInvite(h(), TOKEN); coach.answer = () => Response.json({ coachName: "Ada", accepted: true }); await again(); await sees("Connected with Ada."); expect(kept()).toBeNull();
  });
  it("is still there after a try without a connection", async () => {
    await signal("offline"); await openTrain(); await screen.findByRole("alert"); expect(kept()).toBe(TOKEN);
    await signal("online"); await tap("Try again"); await sees("Ada wants to coach you by voice");
  });
  it("comes after a link that is opened now, whose answer leaves it alone", async () => {
    const now = "B".repeat(43); window.history.replaceState(null, "", `/train?coach=${now}`); await openTrain(); await tap("Let Ada coach me"); await sees("Connected with Ada.");
    expect([asked("accept"), kept()]).toEqual([[{ action: "accept", token: now }], TOKEN]);
  });
  it("shows a link that was opened after the setup as before, with nothing kept", async () => {
    dropInvite(h(), TOKEN); window.history.replaceState(null, "", `/train?coach=${TOKEN}`); coach.answer = () => refuse("adult_required", 403);
    await openTrain(); await sees(/Confirm your birth date in Community first/); expect([screen.queryByRole("link", { name: "Open Community" }), kept()]).toEqual([null, null]);
  });
});

describe("recording a note", () => {
  beforeEach(() => { coach.feed.clients = [client(LINK_1, "Ben")]; });
  const at = (s: number) => act(() => mic.on?.onElapsed?.(s));
  const stopAt = (s: number) => { at(s); act(() => mic.on?.onClip(new Blob(["sound"], { type: "audio/mp4" }))); };
  const plan = async () => { await openTrain(); await tap("Record it"); type("Name of today's session", "Legs"); await tap("Add today's lifts"); await chooseExercise("Squat"); type("Watch for on Squat", "Knees out"); };
  it("marks where each lift begins, and sends it to the person coached", async () => {
    await plan(); await tap("Start recording"); at(12.4); await waitFor(async () => expect((await button("Squat")).hasAttribute("disabled")).toBe(false)); await tap("Squat"); await sees("Why Squat today?");
    await tap("Stop and listen"); expect(mic.stop).toHaveBeenCalled(); stopAt(40); await sees("Every lift is marked"); await button("Play your recording, 0:40"); await button("Play from Squat, 0:12");
    coach.answer = (a) => Response.json(a.action === "sign" ? { uploadUrl: null } : { ok: true });
    coach.feed.notes = [today({ id: NOTE_2, mine: true, to: "Ben" })]; await tap("Send to Ben"); await sees("Your note is waiting at the top of their Train page.");
    expect(asked("post")).toEqual([expect.objectContaining({ linkId: LINK_1, title: "Legs", day: todayIso(), items: [{ name: "Squat", at: 12, cue: "Knees out" }] })]);
    await tap("Done"); await gone("Record it");
  });
  it("keeps the recording when the sheet is closed or sending fails, and sends it once", async () => {
    await plan(); await tap("Start recording"); at(5); await waitFor(() => expect(mic.on).not.toBeNull()); await waitFor(async () => expect((await button("Stop and listen")).hasAttribute("disabled")).toBe(false));
    await tap("Close"); await waitFor(() => expect(mic.stop).toHaveBeenCalled()); stopAt(5);
    await sees("Your voice note is not sent yet"); await tap("Open the recording");
    coach.answer = () => Response.json({ error: "failed" }, { status: 500 }); await tap("Send to Ben"); await sees(/That didn't work/);
    coach.answer = (a) => Response.json(a.action === "sign" ? { uploadUrl: null } : { ok: true }); await tap("Send to Ben"); await sees(/Your note is waiting/);
    expect(new Set(asked("sign").map((a) => "id" in a && a.id)).size).toBe(1); expect(asked("post")).toHaveLength(1);
  });
  const recorded = async () => { await openTrain(); await tap("Record it"); await tap("Start recording"); await waitFor(() => expect(mic.on).not.toBeNull()); stopAt(9); };
  /** What the server does with a post: it stores the note, and only then answers. */
  const stores = (a: CoachAction) => { if (a.action === "post") coach.feed.notes = [today({ id: a.id, linkId: a.linkId, title: a.title, words: a.words, mine: true, to: "Ben" })]; };
  it("is sent when the sheet is closed while the server stores it", async () => {
    await recorded(); const send = globalThis.fetch;
    globalThis.fetch = (url, init) => Promise.race([send(url, init), new Promise<never>((_, stop) => {
      init?.signal?.addEventListener("abort", () => stop(new DOMException("closed", "AbortError"))); })]);
    let arrive = () => {}; const slow = new Promise<void>((done) => { arrive = done; });
    coach.answer = async (a) => { if (a.action === "sign") return Response.json({ uploadUrl: null }); await slow; stores(a); return Response.json({ ok: true }); };
    await tap("Send to Ben"); await waitFor(() => expect(asked("post")).toHaveLength(1)); await tap("Close"); await sees("Your voice note is not sent yet");
    // Opened again meanwhile: it can't be sent twice, recorded over or thrown away, and it ends on "Sent", not on an empty form.
    await tap("Open the recording"); const off = async (name: string) => (await button(name)).hasAttribute("disabled");
    expect([await off("Send to Ben"), await off("Record again or delete")]).toEqual([true, true]);
    arrive(); await sees(/Your note is waiting/); expect(asked("post")).toHaveLength(1);
    await tap("Done"); await gone("Your voice note is not sent yet"); expect(coachRoom(accountHandle()).snapshot().take).toBeNull();
  });
  it("says what went wrong also when the sheet was opened again meanwhile", async () => {
    await recorded(); let answer = () => {}; const slow = new Promise<void>((done) => { answer = done; });
    coach.answer = async (a) => { if (a.action === "sign") return Response.json({ uploadUrl: null }); await slow; return Response.json({ error: "too_many_notes" }, { status: 429 }); };
    await tap("Send to Ben"); await waitFor(() => expect(asked("post")).toHaveLength(1)); await tap("Close"); await tap("Open the recording");
    answer(); await sees("You have sent today's limit of voice notes."); expect((await button("Send to Ben")).hasAttribute("disabled")).toBe(false);
  });
  it("never calls a new recording sent when the answer for the one before it comes late", async () => {
    await recorded(); let answer = () => {}; const slow = new Promise<void>((done) => { answer = done; });
    coach.answer = async (a) => { if (a.action === "sign") return Response.json({ uploadUrl: null }); stores(a); await slow; return Response.json({ ok: true }); };
    await tap("Send to Ben"); await waitFor(() => expect(asked("post")).toHaveLength(1)); await tap("Close"); await act(async () => { await coachRoom(accountHandle()).refresh(true); }); await gone("Your voice note is not sent yet");
    mic.on = null; await tap(/^Voice coaching/); await tap("Record a note"); await tap("Start recording"); await waitFor(() => expect(mic.on).not.toBeNull());
    await act(async () => { answer(); await slow; }); stopAt(9); await button("Send to Ben"); expect(coachRoom(accountHandle()).snapshot().take?.state).toBeUndefined();
  });
  it("is sent when only the answer was lost, and is not offered again", async () => {
    await recorded(); coach.answer = (a) => { stores(a); return a.action === "sign" ? Response.json({ uploadUrl: null }) : Response.json({ error: "internal" }, { status: 500 }); };
    await tap("Send to Ben"); await sees(/Your note is waiting/); noBtn("Send to Ben");
    await tap("Done"); await gone("Your voice note is not sent yet"); noBtn("Open the recording"); expect(asked("post")).toHaveLength(1);
  });
  it("lets go of a recording that turns out to have arrived after the sheet was closed", async () => {
    await recorded(); coach.answer = (a) => a.action === "sign" ? Response.json({ uploadUrl: null }) : Response.json({ error: "internal" }, { status: 500 });
    await tap("Send to Ben"); await sees(/That didn't work/); await tap("Close"); await sees("Your voice note is not sent yet");
    stores(asked("post")[0]); await act(async () => { await coachRoom(accountHandle()).refresh(true); }); await gone("Your voice note is not sent yet");
  });
  it.each([["is opened again", ["Close", "Open the recording"]], ["might be deleted", ["Record again or delete"]]])("looks again whether it arrived when it %s", async (_, taps) => {
    await recorded(); coach.answer = (a) => a.action === "sign" ? Response.json({ uploadUrl: null }) : Response.json({ error: "internal" }, { status: 500 });
    await tap("Send to Ben"); await sees(/That didn't work/); await act(async () => { await coachRoom(accountHandle()).refresh(true); });
    stores(asked("post")[0]); for (const name of taps) await tap(name); await sees(/Your note is waiting/); noBtn("Delete it");
  });
  it("asks before recording over one, and says when it was too short or the microphone is off", async () => {
    await openTrain(); await tap("Record it"); await tap("Start recording"); await waitFor(() => expect(mic.on).not.toBeNull()); stopAt(0.4); await sees(/too short to keep/);
    mic.refuse = true; await tap("Try again"); await sees(/Microphone access is off/); mic.refuse = false; await tap("Try again"); await button("Stop and listen"); stopAt(9);
    await tap("Record again or delete"); await sees(/Record over this one/); await tap("Keep it"); await button("Send to Ben");
    coach.answer = () => Response.json({ error: "failed" }, { status: 500 }); await tap("Send to Ben"); await sees(/That didn't work/);
    await tap("Record again or delete"); await tap("Record over it"); await button("Stop and listen"); stopAt(8); await tap("Send to Ben"); await waitFor(() => expect(asked("sign")).toHaveLength(2));
    expect(new Set(asked("sign").map((a) => "id" in a && a.id)).size).toBe(2); // Another recording is another note.
  });
  it("cannot be recorded over or thrown away while it is being sent", async () => {
    await openTrain(); await tap("Record it"); await tap("Start recording"); await waitFor(() => expect(mic.on).not.toBeNull()); stopAt(9); await tap("Record again or delete");
    let arrive = () => {}; const slow = new Promise<void>((done) => { arrive = done; });
    coach.answer = async (a) => { await slow; return Response.json(a.action === "sign" ? { uploadUrl: null } : { ok: true }); };
    await tap("Send to Ben"); for (const name of ["Record over it", "Delete it"]) expect((await button(name)).hasAttribute("disabled")).toBe(true);
    arrive(); await sees(/Your note is waiting/);
  });
  it("lets a coach of several choose who hears it, and repeat the lifts of the last note", async () => {
    coach.feed.clients = [client(LINK_1, "Ben"), client(LINK_2, "Cleo"), client(NOTE_2, "Dan", false)]; coach.feed.notes = [noteOf({ mine: true, day: "2020-01-01" })];
    await openTrain(); await tap("Record it"); noBtn("Dan"); await tap("Cleo"); await tap("Same lifts as last note"); await button("Remove Plank");
    await tap("Start recording"); await waitFor(() => expect(mic.on).not.toBeNull()); stopAt(20); await button("Send to Cleo");
  });
  const leaves = async (left: string) => { coach.feed.clients = coach.feed.clients.filter((c) => c.label !== left); await act(async () => { await coachRoom(accountHandle()).refresh(true); }); };
  const two = async (who: string) => {
    coach.feed.clients = [client(LINK_1, "Ben"), client(LINK_2, "Cleo")]; await openTrain(); await tap("Record it"); await tap(who); await tap("Start recording");
    await waitFor(() => expect(mic.on).not.toBeNull()); stopAt(20); await tap("Close"); await sees("Your voice note is not sent yet");
  };
  it("never names one person on a note that goes to everyone, also when one is left", async () => {
    await two("Everyone"); await leaves("Cleo"); await tap("Open the recording"); await button("Send to everyone you coach"); noBtn("Send to Ben");
  });
  it("asks who a recording is for once its listener left, as a new note, and can throw it away", async () => {
    await two("Cleo"); const first = coachRoom(accountHandle()).snapshot().take!.id; await leaves("Cleo"); await tap("Open the recording"); await sees(/no longer gets your notes/); noBtn(/^Send to/);
    await tap("Ben"); await button("Send to Ben"); expect(coachRoom(accountHandle()).snapshot().take!.id).not.toBe(first);
    await tap("Record again or delete"); await tap("Delete it"); await sees("This morning's voice note"); expect(coachRoom(accountHandle()).snapshot().take).toBeNull();
  });
  it("goes back to the choice when it is recorded again for someone who left", async () => {
    await two("Cleo"); await leaves("Cleo"); await tap("Open the recording"); await tap("Record again or delete"); await tap("Record over it");
    expect((await button("Start recording")).hasAttribute("disabled")).toBe(true); await tap("Everyone"); expect((await button("Start recording")).hasAttribute("disabled")).toBe(false);
  });
});
