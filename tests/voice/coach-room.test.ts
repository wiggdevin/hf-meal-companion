// @vitest-environment jsdom
/** The coach's voice on this phone: playing, chapters, "heard", failures, and what is left after signing out. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { chapters, clockText, coachOn, freshNote, inviteToken, type CoachAction, type CoachFeed } from "@/lib/training/coach-notes";
import { inviteClient, readCoachFeed, sendNote } from "@/lib/training/coach-notes-client";
import { arrived, coachRoom, createCoachRoom, toHear, type CoachRoom } from "@/lib/training/coach-room";
import { ACCOUNT_B, createFetchStub, ID_A, jsonRes } from "@/tests/health/_body_fixtures";
import { setOnline, setupDomTest, switchAccountTo, teardownDomTest } from "@/tests/health/_body_harness";
import { FakeAudio, LINK_1, NOTE_1, NOTE_2, noteOf, speaker, useFakeAudio } from "@/tests/fixtures/jados-health/fake-audio";

const flush = () => new Promise((done) => setTimeout(done, 5));
let feed: CoachFeed; let h: AccountHandle; let room: CoachRoom; let held: Set<string>;
let refuse: Partial<Record<CoachAction["action"] | "feed", [string, number]>>;
const downloads: string[] = []; const uploads: { type: string | null; size: number }[] = [];
const stub = createFetchStub<CoachAction>("/api/training/coach", ({ body }) => {
  const no = refuse[body?.action ?? "feed"]; if (no) return jsonRes({ error: no[0] }, no[1]);
  if (body === null) return jsonRes(feed);
  if (body.action === "audio") return jsonRes({ audioUrl: `https://audio.test/${body.id}` });
  if (body.action === "sign") return jsonRes({ uploadUrl: "https://audio.test/up" });
  if (body.action === "invite") return jsonRes({ token: "t".repeat(43) });
  return jsonRes({ ok: true });
});
const asked = (action: CoachAction["action"]) => stub.calls.filter((c) => c.body?.action === action);
const state = () => room.snapshot().playback;
beforeEach(() => {
  h = setupDomTest(); held = useFakeAudio(); stub.reset(); refuse = {}; downloads.length = 0; uploads.length = 0;
  stub.install((async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") { const b = init.body as Blob; uploads.push({ type: b.type, size: b.size }); return new Response(null, { status: 200 }); }
    downloads.push(String(url)); return new Response("sound");
  }) as typeof fetch);
  feed = { clients: [], coaches: [], notes: [noteOf()] }; room = createCoachRoom(h);
});
afterEach(() => { room.dispose(); teardownDomTest(); });
const playing = async (from?: number, until?: number) => {
  await room.refresh(); await flush(); await room.play(feed.notes[0], from, until); expect(state().state).toBe("playing"); return speaker();
};

describe("playing a note", () => {
  it("has the note ready before the tap, and stops at the end of one chapter", async () => {
    await room.refresh(); await flush(); expect(downloads).toEqual([`https://audio.test/${NOTE_1}`]);
    await room.play(feed.notes[0], 10, 30); const a = speaker(); expect([a.currentTime, downloads.length]).toEqual([10, 1]);
    a.through(40); expect([a.paused, state()]).toEqual([true, expect.objectContaining({ state: "paused", at: 30, until: null })]);
    await room.play(feed.notes[0]); expect([a.currentTime, state().state]).toEqual([30, "playing"]);
  });
  it("goes on where it was paused, and starts over after the end", async () => {
    const a = await playing(); a.through(7); room.pause(); expect(state()).toMatchObject({ state: "paused", at: 7 });
    await room.play(feed.notes[0]); expect(a.currentTime).toBe(7);
    a.end(); expect(state()).toMatchObject({ state: "idle", at: 0 }); await room.play(feed.notes[0]); expect(a.currentTime).toBe(0);
  });
  it("shows a pause that came from outside the app, such as a phone call", async () => {
    const a = await playing(); a.through(3); a.pause(); expect(state()).toMatchObject({ state: "paused", at: 3 });
  });
  describe("started again from outside the app, by a headset or after a call", () => {
    beforeEach(() => {
      // A browser reports every start of the sound, whoever made it.
      const quiet = FakeAudio.prototype.play;
      vi.spyOn(FakeAudio.prototype, "play").mockImplementation(async function (this: FakeAudio) {
        const was = this.paused; await quiet.call(this); if (was) this.dispatchEvent(new Event("play"));
      });
    });
    it("shows that it plays, counts it as heard, and still stops at the end of the chapter", async () => {
      const a = await playing(10, 30); a.through(14); a.pause(); expect(state()).toMatchObject({ state: "paused", at: 14, until: 30 });
      await a.play(); await flush(); expect(state()).toMatchObject({ state: "playing", at: 14, until: 30 });
      a.through(40); expect([a.paused, a.currentTime, state()]).toEqual([true, 30, expect.objectContaining({ state: "paused", at: 30 })]);
      expect(asked("heard")).toHaveLength(1);
    });
    it("can be paused here again, and stops when the note is gone", async () => {
      const a = await playing(); a.through(3); room.pause(); await a.play(); await flush(); expect(state().state).toBe("playing");
      room.pause(); expect([a.paused, state().state]).toEqual([true, "paused"]); await a.play(); await flush();
      feed = { ...feed, notes: [] }; await room.refresh(true); expect([a.paused, state().id]).toEqual([true, null]);
    });
    it("a tap here starts it once, and a pause right after a tap stands", async () => {
      const a = await playing(); expect(a.plays).toBe(1); a.through(3); room.pause();
      const job = room.play(feed.notes[0]); room.pause(); await job; await flush(); expect([a.paused, state().state]).toEqual([true, "paused"]);
    });
  });
  it("asks for one more tap when the phone holds back sound", async () => {
    FakeAudio.refuse = "NotAllowedError"; await room.refresh(); await flush(); await room.play(feed.notes[0]); expect(state().state).toBe("tap");
    FakeAudio.refuse = null; await room.play(feed.notes[0]); expect([state().state, downloads.length]).toEqual(["playing", 1]);
  });
  it("leaves nothing for a headset button to play once the coach ends the link", async () => {
    const a = await playing(); a.through(3); room.pause(); expect(a.clip).not.toBeNull();
    feed = { ...feed, notes: [] }; await room.refresh(true); await flush(); expect([a.paused, a.clip]).toEqual([true, null]);
  });
  it("only plays the last note that was tapped", async () => {
    feed.notes.push(noteOf({ id: NOTE_2 })); await room.refresh(); await flush();
    await Promise.all([room.play(feed.notes[1]), room.play(feed.notes[0])]); await flush();
    expect(state()).toMatchObject({ id: NOTE_1, state: "playing" }); expect(speaker().plays).toBe(1);
  });
  it("stays silent when it was paused while loading", async () => {
    const job = room.play(feed.notes[0]); room.pause(); await job; expect([state().state, speaker().plays]).toEqual(["paused", 0]);
  });
  it("says why it could not play, and fetches a broken recording again", async () => {
    const a = await playing(); a.fail(); expect(state()).toMatchObject({ state: "failed", message: expect.stringMatching(/could not be played/) });
    expect(held.size).toBe(0); await room.play(feed.notes[0]); expect([state().state, downloads.length]).toEqual(["playing", 2]);
  });
  it("drops a note the coach deleted, even while it plays", async () => {
    const a = await playing(); feed = { ...feed, notes: [] }; await room.refresh(true);
    expect([a.paused, a.getAttribute("src"), state().id, held.size]).toEqual([true, null, null, 0]);
  });
  it("never plays the note before it when a second one can't be fetched", async () => {
    feed.notes.push(noteOf({ id: NOTE_2 })); const a = await playing(); refuse.audio = ["failed", 500]; await room.play(feed.notes[1]);
    expect([state(), a.paused, a.getAttribute("src")]).toEqual([expect.objectContaining({ id: NOTE_2, state: "failed" }), true, null]);
    await room.play(feed.notes[1]); expect([state().state, a.plays]).toEqual(["failed", 1]);
  });
  it("stops by itself, mid-note, once the coach has taken it back", async () => {
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now); const a = await playing(); a.through(5); feed = { ...feed, notes: [] };
    now += 61_000; a.reach(6); await flush(); expect([a.paused, state().id, held.size]).toEqual([true, null, 0]);
  });
  it("checks at the tap, so a kept recording of a link that ended goes silent at once", async () => {
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now); const a = await playing(); room.pause(); const [note] = feed.notes;
    feed = { ...feed, notes: [] }; now += 6_000; await room.play(note); await flush(); expect([a.paused, state().id, held.size]).toEqual([true, null, 0]);
  });
});

describe("ending a link or deleting a note here", () => {
  const LINK_9 = "d9d9d9d9-dddd-4ddd-8ddd-dddddddddddd";
  it("clears its notes, sound and recordings at once, though the next read fails", async () => {
    feed = { clients: [], coaches: [{ id: LINK_1, name: "Ada" }, { id: LINK_9, name: "Ada" }], notes: [noteOf(), noteOf({ id: NOTE_2, linkId: LINK_9 })] };
    const a = await playing(); refuse.feed = ["failed", 500]; room.forget(LINK_1); await room.refresh(true);
    expect([a.paused, a.getAttribute("src"), state().id, held.size]).toEqual([true, null, null, 0]);
    expect(room.snapshot().feed).toMatchObject({ coaches: [{ id: LINK_9 }], notes: [{ id: NOTE_2 }] });
  });
  it("does not let an answer already on its way bring it back, nor a recording still loading", async () => {
    await room.refresh(); await flush(); const reading = room.refresh(true); const load = room.play(noteOf({ id: NOTE_2 })); room.forget(NOTE_1); room.forget(NOTE_2);
    await Promise.all([reading, load]); await flush(); expect([room.snapshot().feed?.notes, held.size]).toEqual([[], 0]);
  });
  it("still plays a recording it has when there is no connection", async () => {
    await room.refresh(); await flush(); refuse.feed = ["failed", 500]; refuse.audio = ["failed", 500]; await room.refresh(true); await room.play(feed.notes[0]);
    expect(state().state).toBe("playing");
  });
  it("lets a recording go after two hours without a word from the server, and plays it again once it is back", async () => {
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now); const a = await playing(); room.pause(); const [note] = feed.notes;
    refuse.feed = ["failed", 500]; refuse.audio = ["failed", 500]; now += 7_100_000; await room.play(note); expect(state().state).toBe("playing"); room.pause();
    now += 200_000; await room.play(note); expect([state().state, a.paused, held.size]).toEqual(["failed", true, 0]);
    refuse = {}; await room.refresh(true); await room.play(note); expect(state().state).toBe("playing");
  });
  it("lets go of the sound of a note that is listed only to be deleted", async () => {
    feed.notes = [noteOf({ mine: true })]; const a = await playing(); feed = { ...feed, notes: [noteOf({ mine: true, playable: false })] }; await room.refresh(true);
    expect([a.paused, state().id, held.size, room.snapshot().feed?.notes.length]).toEqual([true, null, 0, 1]);
    refuse.audio = ["adult_required", 403]; await room.play(feed.notes[0]); expect(state().state).toBe("failed");
  });
});

describe("telling the coach it was heard", () => {
  it("waits for ten seconds of listening, and tells once", async () => {
    const a = await playing(); a.through(9); a.reach(50); expect(asked("heard")).toHaveLength(0); // A jump ahead is not listening.
    a.through(52); await flush(); expect(asked("heard")).toHaveLength(1); expect(room.snapshot().feed?.notes[0].heard).toBe(1);
    a.end(); await flush(); expect(asked("heard")).toHaveLength(1);
  });
  it("counts a short note at its end, and tries again after a failure", async () => {
    refuse.heard = ["failed", 500]; const a = await playing(); a.end(); await flush(); expect(room.snapshot().feed?.notes[0].heard).toBe(0);
    refuse = {}; await room.play(feed.notes[0]); a.end(); await flush(); expect([asked("heard").length, room.snapshot().feed?.notes[0].heard]).toEqual([2, 1]);
  });
  it("never reports a coach's own note", async () => {
    feed.notes = [noteOf({ mine: true })]; const a = await playing(); a.end(); await flush(); expect(asked("heard")).toHaveLength(0);
  });
});

describe("the feed", () => {
  const reads = () => stub.calls.filter((c) => c.method === "GET").length;
  it("is read once a minute, retried ten seconds after a failure, and at once when back online", async () => {
    let now = 1_000_000; vi.spyOn(Date, "now").mockImplementation(() => now); const off = room.subscribe(() => undefined);
    refuse.feed = ["failed", 500]; await room.refresh(); await room.refresh(); expect([reads(), room.snapshot().reached]).toEqual([1, false]);
    now += 10_000; await room.refresh(); expect(reads()).toBe(2);
    refuse = {}; window.dispatchEvent(new Event("online")); await vi.waitFor(() => expect(room.snapshot().reached).toBe(true)); expect(reads()).toBe(3);
    now += 59_000; await room.refresh(); expect(reads()).toBe(3); now += 1_000; await room.refresh(); expect(reads()).toBe(4); off();
  });
  it("keeps the last notes when a later read fails", async () => {
    await room.refresh(); refuse.feed = ["failed", 500]; await room.refresh(true);
    expect([room.snapshot().feed?.notes.length, room.snapshot().reached]).toEqual([1, false]);
  });
  it("leaves nothing behind for the next account", async () => {
    room.dispose(); room = coachRoom(h); const a = await playing(); room.keep({ id: ID_A, linkId: null, title: "x", words: "", items: [], clip: new Blob(["x"]), seconds: 5 });
    const next = await switchAccountTo(ACCOUNT_B);
    expect([a.paused, held.size, room.snapshot().take, room.snapshot().feed]).toEqual([true, 0, null, null]);
    const other = coachRoom(next); expect([other === room, other.snapshot().feed]).toEqual([false, null]); other.dispose();
  });
});

describe("sending a note", () => {
  const draft = { id: ID_A, linkId: null, day: "2026-01-01", title: "Legs", words: null, items: [] };
  const clip = new Blob(["sound"], { type: "audio/mp4;codecs=mp4a.40.2" });
  it("uploads as the plain type the bucket takes, then posts", async () => {
    expect(await sendNote(h, draft, clip)).toEqual({ ok: true, value: true });
    expect(uploads).toEqual([{ type: "audio/mp4", size: 5 }]); expect(stub.calls.map((c) => c.body?.action)).toEqual(["sign", "post"]);
  });
  it("puts every refusal in words", async () => {
    refuse.post = ["no_listener", 409]; expect(await sendNote(h, draft, clip)).toMatchObject({ code: "no_listener", message: expect.stringMatching(/accept your invite/) });
    refuse.invite = ["adult_required", 403]; expect(await inviteClient(h, "A", "B")).toMatchObject({ message: expect.stringMatching(/for adults/) });
    setOnline(false); expect(await readCoachFeed(h)).toMatchObject({ code: "offline" });
  });
});

describe("what a note says", () => {
  const now = Date.parse("2026-03-02T09:00:00Z"); const note = noteOf({ day: "2026-03-02", createdAt: "2026-03-02T06:00:00Z" });
  it("is cut into an opening and one chapter per marked lift, in the order heard", () => {
    const parts = (items: [string, number | null][]) => chapters({ seconds: 60, items: items.map(([name, at]) => ({ name, at, cue: null })) }).map((c) => [c.name, c.from, c.to]);
    expect(parts([["Row", 30], ["Squat", 10], ["Plank", null]])).toEqual([[null, 0, 10], ["Squat", 10, 30], ["Row", 30, 60]]);
    expect(parts([])).toEqual([[null, 0, 60]]); expect(parts([["Squat", 0], ["Row", 60]])).toEqual([["Squat", 0, 60]]);
  });
  it("is today's by its date, or when it came in the last 18 hours", () => {
    expect([freshNote(note, "2026-03-02", now + 1e9), freshNote(note, "2026-03-03", now), freshNote(note, "2026-03-03", now + 16 * 3.6e6)]).toEqual([true, true, false]);
    expect(toHear({ clients: [], coaches: [], notes: [{ ...note, id: NOTE_2, heard: 1 }, note, { ...note, mine: true }] }, "2026-03-02", now).map((n) => n.id)).toEqual([NOTE_1, NOTE_2]);
  });
  it("is found for the lift on screen, whatever its capitals, and never from an old or own note", () => {
    const on = (name: string, n = note) => coachOn([n], name, "2026-03-02", now)?.item.cue;
    expect([on("squat"), on("Plank"), on("Row"), on("Deadlift"), on("Squat", { ...note, mine: true }), on("Squat", { ...note, day: "2026-02-20", createdAt: "2026-02-20T06:00:00Z" })])
      .toEqual(["Knees follow the toes", "Breathe", null, undefined, undefined, undefined]);
  });
  it("reads an invite from a link or a bare code", () => {
    const code = "A".repeat(43);
    expect([inviteToken(` https://x.test/train?coach=${code}#a `), inviteToken(code), inviteToken("hello"), inviteToken(`https://x.test/?coach=${code}A`)]).toEqual([code, code, null, null]);
    expect([clockText(0), clockText(65.9)]).toEqual(["0:00", "1:05"]);
  });
});

describe("a recording whose answer was lost", () => {
  const take = { id: NOTE_1, linkId: LINK_1, title: "Legs today", words: "Go easy. ", items: [], clip: new Blob(["x"]), seconds: 3 };
  const listed = (words: string | null, over = {}) => ({ clients: [], coaches: [], notes: [noteOf({ mine: true, words, title: "Legs today", ...over })] });
  it("has arrived once it is listed with the words it has now, and not while the list holds earlier ones", () => {
    expect([arrived({ take, feed: listed("Go easy.") }), arrived({ take: { ...take, words: "" }, feed: listed(null) })]).toEqual([true, true]);
    expect([arrived({ take, feed: listed("Go.") }), arrived({ take, feed: listed(null) })]).toEqual([false, false]);
  });
  it("has not arrived while the list holds another name or listener, and knows the name an unnamed one is sent under", () => {
    const heard = (t: object, over: object = {}) => arrived({ take: { ...take, ...t }, feed: listed("Go easy.", over) });
    expect([heard({ title: "Arms today" }), heard({ linkId: null }), heard({}, { linkId: null })]).toEqual([false, false, false]);
    expect([heard({ title: " Legs today " }), heard({ linkId: null }, { linkId: null }), heard({ title: " " }, { title: "Today's session" })]).toEqual([true, true, true]);
  });
  it("says in words that an earlier version was sent", async () => {
    refuse = { post: ["already_sent", 409] };
    expect(await sendNote(h, { id: NOTE_1, linkId: LINK_1, day: "2026-12-20", title: "Legs", words: null, items: [] }, new Blob(["x"], { type: "audio/mp4" })))
      .toEqual({ ok: false, code: "already_sent", message: "An earlier version of this note was already sent. Record it again to send the change." });
  });
});
