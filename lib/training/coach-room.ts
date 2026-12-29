// The coach's voice on this phone: what was sent, what is playing, and a recording not sent yet. One per signed-in account, in memory.
import { isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { freshNote, type CoachFeed, type CoachNote, type NoteItem } from "@/lib/training/coach-notes";
import { fetchNoteAudio, markHeard, readCoachFeed, type CoachAnswer } from "@/lib/training/coach-notes-client";

export type PlayState = "idle" | "loading" | "playing" | "paused" | "tap" | "failed";
export type Playback = { id: string | null; state: PlayState; at: number; until: number | null; message: string | null };
/** A recording being made. It outlives the sheet, so closing that by mistake loses nothing. */
export type Take = { id: string; linkId: string | null; title: string; words: string; items: NoteItem[]; clip: Blob | null; seconds: number; state?: "sending" | "sent"; problem?: string | null };
export type RoomSheet = { kind: "coaching" } | { kind: "record" } | { kind: "invite"; token: string };
export type RoomView = { feed: CoachFeed | null; reached: boolean | null; playback: Playback; take: Take | null; sheet: RoomSheet | null };
export type CoachRoom = ReturnType<typeof createCoachRoom>;

const SILENT: Playback = { id: null, state: "idle", at: 0, until: null, message: null };
const REFRESH_MS = 60_000;
const RETRY_MS = 10_000;
const CHECK_MS = 5_000;
const HEARD_SECONDS = 10;
const KEPT_CLIPS = 3;
/** How long a recording still plays after the server last confirmed the notes: one workout without a signal, not longer.
 *  With a connection, a link that ended stops it at the next tap, or within a minute while it plays. */
const OFFLINE_MS = 2 * 60 * 60_000;

export function createCoachRoom(h: AccountHandle) {
  let view: RoomView = { feed: null, reached: null, playback: SILENT, take: null, sheet: null };
  const watchers = new Set<() => void>();
  const clips = new Map<string, string>();
  const loads = new Map<string, Promise<CoachAnswer<string>>>();
  const told = new Set<string>();
  const listened = new Map<string, number>();
  /** Links ended and notes deleted here. Neither comes back, so an older answer still on its way can't bring them back. */
  const over = new Set<string>();
  let audio: HTMLAudioElement | null = null, loaded: string | null = null;
  let readAt = -Infinity, seenAt = -Infinity, reading: Promise<void> | null = null, turn = 0, last = 0, gone = false;

  const set = (patch: Partial<RoomView>) => {
    if (gone) return; view = { ...view, ...patch };
    if (view.sheet?.kind !== "record" && arrived(view)) view = { ...view, take: null }; // An open sheet still shows that it was sent.
    watchers.forEach((fn) => fn());
  };
  const say = (patch: Partial<Playback>) => set({ playback: { ...view.playback, ...patch } });
  const noteOf = (id: string | null) => view.feed?.notes.find((n) => n.id === id);
  const mayPlay = (id: string) => noteOf(id)?.playable === true;

  /** Empties the speaker, so the next play can never start the note before it. */
  // Without `load()` the element keeps the clip it already has, and a headset button can play it.
  const unload = () => { audio?.pause(); audio?.removeAttribute("src"); audio?.load(); loaded = null; };
  const drop = (id: string) => { const url = clips.get(id); if (url) URL.revokeObjectURL(url); clips.delete(id); };
  const load = (id: string): Promise<CoachAnswer<string>> => {
    const kept = clips.get(id);
    if (kept) { clips.delete(id); clips.set(id, kept); return Promise.resolve({ ok: true, value: kept }); }
    const running = loads.get(id); if (running) return running;
    const job = fetchNoteAudio(h, id).then((got): CoachAnswer<string> => {
      if (!got.ok) return got;
      if (gone) return { ok: false, code: "failed", message: "" };
      if (view.feed && !mayPlay(id)) return { ok: false, code: "not_found", message: "That voice note is no longer there." };
      const url = URL.createObjectURL(got.value); clips.set(id, url);
      for (const old of [...clips.keys()]) if (clips.size > KEPT_CLIPS && old !== id && old !== view.playback.id) drop(old);
      return { ok: true, value: url };
    }).finally(() => { loads.delete(id); });
    loads.set(id, job); return job;
  };
  /** Told once a real part of it was played, not at the first tap. */
  const tell = (id: string) => {
    const note = noteOf(id); if (!note || note.mine || note.heard > 0 || told.has(id)) return;
    told.add(id);
    markHeard(h, id).then((r) => {
      if (!r.ok) { told.delete(id); return; }
      if (view.feed) set({ feed: { ...view.feed, notes: view.feed.notes.map((n) => (n.id === id ? { ...n, heard: 1 } : n)) } });
    }, () => { told.delete(id); });
  };
  const speaker = (): HTMLAudioElement => {
    if (audio) return audio;
    const a = new Audio(); a.preload = "auto"; audio = a;
    a.addEventListener("timeupdate", () => {
      const { id, until, state } = view.playback; if (id === null || state !== "playing") return;
      const step = a.currentTime - last; last = a.currentTime;
      if (step > 0 && step < 2) listened.set(id, (listened.get(id) ?? 0) + step);
      if ((listened.get(id) ?? 0) >= HEARD_SECONDS) tell(id);
      void refresh(); // Once a minute at most: a coach who ends the link or deletes the note stops it here too.
      if (until !== null && a.currentTime >= until) { a.pause(); say({ state: "paused", at: until, until: null }); } else say({ at: a.currentTime });
    });
    a.addEventListener("pause", () => { if (view.playback.state === "playing") say({ state: "paused", at: a.currentTime }); });
    // Started again from outside the app, by a headset or after a call: it goes on as if tapped here, with its chapter end and its checks.
    a.addEventListener("play", () => {
      const { id, state, until } = view.playback;
      if (!a.paused && id !== null && loaded === id && state !== "playing" && state !== "loading") void play({ id }, a.currentTime, until);
    });
    a.addEventListener("ended", () => { const { id } = view.playback; if (id) tell(id); say({ state: "idle", at: 0, until: null }); });
    a.addEventListener("error", () => {
      const { id } = view.playback; if (id === null || !a.getAttribute("src")) return;
      turn += 1; unload(); drop(id); say({ state: "failed", message: "That note could not be played. Try again." });
    });
    return a;
  };
  const seek = (a: HTMLAudioElement, to: number) => {
    const go = () => { last = to; if (Math.abs(a.currentTime - to) > 0.05) a.currentTime = to; };
    if (a.readyState > 0) go(); else a.addEventListener("loadedmetadata", go, { once: true });
  };

  /** Plays a note from where it was left, or from `from`, and stops at `until` if given. */
  const play = async (note: Pick<CoachNote, "id">, from?: number, until: number | null = null): Promise<void> => {
    const a = speaker(); const mine = ++turn; const now = view.playback; const same = now.id === note.id;
    const at = from ?? (same && now.state !== "idle" ? now.at : 0);
    if (clips.size > 0 && Date.now() - seenAt > OFFLINE_MS) { unload(); [...clips.keys()].forEach(drop); }
    if (loaded !== note.id) {
      unload(); set({ playback: { id: note.id, state: "loading", at, until, message: null } });
      let got: CoachAnswer<string>;
      try { got = await load(note.id); } catch { return; } // Signed in to another account now.
      if (mine !== turn || gone) return;
      if (!got.ok) { say({ state: "failed", message: got.message }); if (got.code === "not_found") void refresh(true); return; }
      a.src = got.value; loaded = note.id;
    }
    // The phone allows sound only right at the tap, so it starts now and is checked meanwhile: a note that is no longer theirs stops.
    if (Date.now() - readAt >= CHECK_MS) void refresh(true);
    seek(a, at); set({ playback: { id: note.id, state: "loading", at, until, message: null } });
    try { await a.play(); if (mine === turn) say({ state: "playing" }); }
    catch (e) {
      if (mine !== turn) return;
      // Some phones only start sound within the tap itself. The recording is here now, so the next tap plays at once.
      if ((e as { name?: unknown } | null)?.name === "NotAllowedError") say({ state: "tap" });
      else if (view.playback.state === "loading") say({ state: "failed", message: "That note could not be played. Try again." });
    }
  };
  const pause = () => { turn += 1; audio?.pause(); if (["playing", "loading"].includes(view.playback.state)) say({ state: "paused" }); };

  /** Shows these people and notes, and lets go of every recording that is no longer among them. */
  const settle = (next: CoachFeed) => {
    const left = (x: { id: string; linkId?: string | null }) => !over.has(x.id) && !(x.linkId && over.has(x.linkId));
    set({ feed: { clients: next.clients.filter(left), coaches: next.coaches.filter(left), notes: next.notes.filter(left) } });
    const playing = view.playback.id;
    if (playing !== null && !mayPlay(playing)) { turn += 1; set({ playback: SILENT }); unload(); }
    for (const id of [...clips.keys()]) if (!mayPlay(id)) drop(id);
  };
  /** The server confirmed this link ended or this note is deleted: it goes from the phone now, whether or not the next read succeeds. */
  const forget = (id: string) => { over.add(id); if (view.feed) settle(view.feed); };

  const refresh = (force = false): Promise<void> => {
    if (reading) return force ? reading.then(() => refresh(true)) : reading;
    if (gone || (!force && Date.now() - readAt < REFRESH_MS)) return Promise.resolve();
    readAt = Date.now();
    reading = readCoachFeed(h).then((got) => {
      if (!got.ok) { readAt = Date.now() - REFRESH_MS + RETRY_MS; set({ reached: false }); return; }
      seenAt = Date.now(); set({ reached: true }); settle(got.value);
      const next = toHear(view.feed)[0]; if (next && next.heard === 0) void load(next.id).catch(() => undefined);
    }, () => undefined).finally(() => { reading = null; });
    return reading;
  };
  const back = () => { if (document.visibilityState === "visible") void refresh(); };
  const online = () => { void refresh(view.reached !== true); };
  const dispose = () => {
    if (gone) return; pause(); unload(); [...clips.keys()].forEach(drop);
    view = { feed: null, reached: null, playback: SILENT, take: null, sheet: null }; watchers.forEach((fn) => fn()); gone = true;
    window.removeEventListener("online", online); document.removeEventListener("visibilitychange", back);
  };
  return {
    snapshot: () => view, refresh, forget, play, pause, dispose,
    subscribe: (fn: () => void) => {
      if (watchers.size === 0) { window.addEventListener("online", online); document.addEventListener("visibilitychange", back); }
      watchers.add(fn);
      return () => {
        watchers.delete(fn);
        if (watchers.size === 0) { window.removeEventListener("online", online); document.removeEventListener("visibilitychange", back); }
      };
    },
    keep: (take: Take | null) => set({ take }),
    edit: (patch: Partial<Take>) => { if (view.take) set({ take: { ...view.take, ...patch } }); },
    show: (sheet: RoomSheet | null) => { set({ sheet }); if (sheet?.kind === "record" && view.take?.clip) void refresh(true); },
  };
}
/** The name a recording is sent under. */
export const titleSent = (take: Pick<Take, "title">): string => take.title.trim() || "Today's session";
/** The server took this very recording, or lists it for the same listener with the name and words it has now: it was sent, also when
 *  the answer that said so was lost. */
export const arrived = ({ take, feed }: Pick<RoomView, "take" | "feed">): boolean =>
  take?.clip != null && (take.state === "sent" || feed?.notes.some((n) => n.mine && n.id === take.id
    && n.linkId === take.linkId && n.title === titleSent(take) && (n.words ?? "") === take.words.trim()) === true);
/** Who a recording is for, in words, or null once that person no longer gets notes. "Everyone" stays everyone, also with one person
 *  left: anyone who joins before it is sent hears it too. */
export const forWhom = (take: Pick<Take, "linkId">, people: CoachFeed["clients"]): string | null =>
  take.linkId === null ? "everyone you coach" : people.find((p) => p.id === take.linkId)?.label ?? null;
/** Today's notes for this person, those not played yet first, then the newest. */
export const toHear = (feed: CoachFeed | null, today = todayIso(), now = Date.now()): CoachNote[] =>
  (feed?.notes ?? []).filter((n) => !n.mine && freshNote(n, today, now)).sort((a, b) => Math.min(a.heard, 1) - Math.min(b.heard, 1));

let open: { h: AccountHandle; room: CoachRoom } | null = null;
onAccountGone(() => { open?.room.dispose(); open = null; });
export function coachRoom(h: AccountHandle): CoachRoom {
  if (open && open.h.userId === h.userId && open.h.epoch === h.epoch) return open.room;
  const room = createCoachRoom(h);
  if (isCurrent(h)) { open?.room.dispose(); open = { h, room }; }
  return room;
}
