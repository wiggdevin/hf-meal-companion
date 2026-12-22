// @vitest-environment jsdom
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { BUILD_SECONDS, createMusic, music, START_WAIT_MS } from "@/lib/training/music";
import { MIX_PAD, MIXES, mixFile, ownMusic, readMusicPrefs, rememberMusic } from "@/lib/training/music-mixes";
import { FakeContext, useFakeMusic } from "@/tests/fixtures/fake-music";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
let files: ReturnType<typeof useFakeMusic>;
const ctx = () => FakeContext.last!;
const level = () => ctx().gains[1].gain, duck = () => ctx().gains[0].gain, tone = () => ctx().tones[0].frequency;
beforeEach(() => {
  localStorage.clear(); unbindAccount(); files = useFakeMusic();
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => files.answer(String(input)));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the mixes", () => {
  it("ships every file, small enough for a phone connection", () => {
    for (const m of MIXES) {
      const file = path.resolve(__dirname, "../../public", mixFile(m.id).slice(1));
      expect([m.id, existsSync(file)]).toEqual([m.id, true]); expect(statSync(file).size).toBeLessThan(2_000_000);
    }
    expect(new Set(MIXES.map((m) => m.id)).size).toBe(MIXES.length);
  });
  it("loops whole bars at the tempo it names", () => {
    for (const m of MIXES) { const bars = (m.loop * m.bpm) / 240; expect([m.id, Math.abs(bars - Math.round(bars)) < 0.15]).toEqual([m.id, true]); }
  });
});

describe("a playlist of their own", () => {
  it("takes the link out of what a music app shares", () => {
    expect(ownMusic("Listen to Leg day https://open.spotify.com/playlist/abc?si=1 on Spotify")).toEqual({ url: "https://open.spotify.com/playlist/abc?si=1", service: "Spotify" });
    expect(ownMusic("https://music.apple.com/us/playlist/x/pl.1")?.service).toBe("Apple Music");
    expect(ownMusic("https://music.youtube.com/playlist?list=1")?.service).toBe("YouTube Music");
  });
  it("refuses anything that is not a music app", () => {
    for (const bad of ["", "leg day", "javascript:alert(1)", "http://open.spotify.com/x", "https://open.spotify.com.evil.test/x", "https://evil.test/?https://open.spotify.com/x",
      "https://me@open.spotify.com/x", "https://:key@open.spotify.com/x", "https://music.amazon.xy.com/one", "https://music.amazon.evil/one", "https://open.spotify.com:8443/x", `https://open.spotify.com/${"x".repeat(500)}`]) expect([bad, ownMusic(bad)]).toEqual([bad, null]);
  });
  it("is kept for this account only, and a damaged copy is dropped", () => {
    const a = bindAccount(A); rememberMusic(a, { mix: "drive" }); rememberMusic(a, { own: ownMusic("https://on.soundcloud.com/x") });
    expect(readMusicPrefs(a)).toEqual({ mix: "drive", own: { url: "https://on.soundcloud.com/x", service: "SoundCloud" } });
    const b = bindAccount(B); expect(readMusicPrefs(b)).toEqual({ mix: null, own: null });
    rememberMusic(a, { mix: "calm" }); expect(readMusicPrefs(b).mix).toBeNull();
    const again = bindAccount(A); expect(readMusicPrefs(again).mix).toBe("drive");
    rememberMusic(again, { mix: "gone" }); expect(readMusicPrefs(again).mix).toBeNull();
  });
});

describe("playing", () => {
  it("loops between the marks inside the file, so encoder padding is never heard", async () => {
    const m = createMusic(); await m.play("drive"); const [source] = ctx().sources;
    expect(m.snapshot()).toEqual({ mix: "drive", state: "playing" });
    expect([source.loop, source.loopStart, source.loopEnd, source.started]).toEqual([true, MIX_PAD, MIX_PAD + 72, [MIX_PAD]]);
  });
  it("goes soft for a rest and is full again as it ends", async () => {
    const m = createMusic(() => 0); await m.play("drive");
    m.scene({ kind: "rest", endsAt: 90_000 });
    expect(level().steps.slice(-2)).toEqual([["set", 0.55, 90 - BUILD_SECONDS], ["ramp", 1, 90]]); expect(tone().steps.at(-1)).toEqual(["ramp", 18_000, 90]);
    m.scene({ kind: "rest", endsAt: 5_000 }); expect(level().steps.at(-1)).toEqual(["ramp", 1, 5]);
    m.scene({ kind: "hold" }); expect(level().steps.at(-1)).toEqual(["ramp", 0.55, 1.6]);
    m.scene({ kind: "lift" }); expect(level().steps.at(-1)).toEqual(["ramp", 1, 0.4]);
  });
  it("starts soft when the music is turned on in the middle of a rest", async () => {
    const m = createMusic(() => 0); m.scene({ kind: "rest", endsAt: 60_000 }); await m.play("warm"); expect(level().steps.at(-1)).toEqual(["ramp", 1, 60]); expect(level().steps[1][1]).toBe(0.55);
  });
  it("drops under the coach, also when the coach was already talking", async () => {
    const m = createMusic(); m.duck(true); await m.play("drive"); expect(duck().value).toBeLessThan(0.2); m.duck(false); ctx().currentTime = 1; expect(duck().value).toBe(1);
  });
  it("plays the last mix chosen, however slowly the first one arrives", async () => {
    const m = createMusic(); files.hold(mixFile("heavy")); const slow = m.play("heavy"); await m.play("calm"); files.letGo(mixFile("heavy")); await slow;
    expect(m.snapshot()).toEqual({ mix: "calm", state: "playing" }); expect(ctx().sources.map((s) => s.buffer?.of)).toEqual([mixFile("calm")]);
  });
  it("pausing while another mix loads leaves the one that was heard, under its own name", async () => {
    const m = createMusic(); await m.play("drive"); files.hold(mixFile("heavy")); const slow = m.play("heavy"); m.pause(); files.letGo(mixFile("heavy")); await slow;
    expect(m.snapshot()).toEqual({ mix: "drive", state: "paused" }); await m.play("drive"); expect(m.snapshot().state).toBe("playing"); expect(ctx().sources).toHaveLength(1);
  });
  it("says when a mix cannot be had, and plays on the next try", async () => {
    const m = createMusic(); files.broken.add(mixFile("iron")); await m.play("iron"); expect(m.snapshot()).toEqual({ mix: "iron", state: "failed" });
    files.broken.clear(); await m.play("iron"); expect(m.snapshot().state).toBe("playing");
  });
  it("shows a phone call as a pause and carries on after it", async () => {
    const m = createMusic(); await m.play("drive"); ctx().interrupt("interrupted"); expect(m.snapshot().state).toBe("paused"); ctx().interrupt("running"); expect(m.snapshot().state).toBe("playing");
    m.pause(); ctx().interrupt("running"); expect(m.snapshot().state).toBe("paused");
  });
  it("stops when the lift leaves the screen, and only that lift picks it up again", async () => {
    vi.useFakeTimers(); const m = createMusic(); await m.play("drive"); m.leave("one"); expect(m.snapshot().state).toBe("off");
    await vi.advanceTimersByTimeAsync(1500); expect(ctx().state).toBe("suspended");
    m.back("two"); expect(m.snapshot().state).toBe("off"); m.back("one"); expect(m.snapshot().state).toBe("off");
    await m.play("drive"); m.leave("one"); m.back("one"); await vi.advanceTimersByTimeAsync(1500); expect([m.snapshot().state, ctx().state]).toEqual(["playing", "running"]);
  });
  it("never lets a paused mix be heard again when another is chosen, or after leaving", async () => {
    const m = createMusic(); await m.play("drive"); m.pause(); await Promise.resolve(); files.hold(mixFile("heavy")); const slow = m.play("heavy");
    expect(ctx().sources[0].stopped).toEqual([0]); files.letGo(mixFile("heavy")); await slow; expect(m.snapshot()).toEqual({ mix: "heavy", state: "playing" });
    m.pause(); m.leave("one"); expect(ctx().sources[1].stopped).toEqual([0]);
  });
  it("cuts a mix that was still fading out when the sound stops, so it is never heard later", async () => {
    const m = createMusic(); await m.play("drive"); await m.play("heavy"); expect([ctx().sources[0].stopped.length, ctx().sources[0].cut]).toEqual([1, false]);
    m.pause(); expect(ctx().sources[0].cut).toBe(true); await m.play("heavy"); await m.play("iron"); expect(ctx().sources[1].cut).toBe(false);
    ctx().interrupt("interrupted"); expect([ctx().sources[1].cut, ctx().sources[2].cut]).toEqual([true, false]);
  });
  it("does not call a mix playing that is still on its way when a call ends", async () => {
    const m = createMusic(); await m.play("drive"); files.hold(mixFile("iron")); const slow = m.play("iron"); ctx().interrupt("interrupted"); ctx().interrupt("running");
    expect(m.snapshot()).toEqual({ mix: "iron", state: "loading" }); files.letGo(mixFile("iron")); await slow; expect(m.snapshot()).toEqual({ mix: "iron", state: "playing" });
  });
  it("offers the tap when the phone holds the start back, and plays on it", async () => {
    vi.useFakeTimers(); const m = createMusic(); FakeContext.withheld = true; const waiting = m.play("drive"); expect(m.snapshot().state).toBe("loading");
    await vi.advanceTimersByTimeAsync(START_WAIT_MS); await waiting; expect(m.snapshot().state).toBe("paused");
    FakeContext.withheld = false; await m.play("drive"); expect([m.snapshot().state, ctx().sources.length]).toEqual(["playing", 1]);
  });
  it("is where the rest is after a phone call, not where the call found it", async () => {
    let time = 0; const m = createMusic(() => time); await m.play("drive"); m.scene({ kind: "rest", endsAt: 60_000 });
    ctx().currentTime = 10; ctx().interrupt("interrupted"); time = 90_000; ctx().interrupt("running"); ctx().currentTime = 10.5; expect(level().value).toBe(1);
  });
  it("begins part way up when it is turned on in the last seconds of a rest", async () => {
    const m = createMusic(() => 0); m.scene({ kind: "rest", endsAt: 5_000 }); await m.play("drive");
    expect(level().value).toBeCloseTo(Math.sqrt(0.55), 5); ctx().currentTime = 5; expect(level().value).toBe(1);
  });
  it("does not jump when a rest grows while the music is building", async () => {
    const m = createMusic(() => 0); await m.play("drive"); m.scene({ kind: "rest", endsAt: 10_000 }); m.scene({ kind: "hold" }); ctx().currentTime = 0.8;
    const heard = level().value; expect(heard).toBeGreaterThan(0.55); expect(heard).toBeLessThan(1); m.scene({ kind: "lift" }); expect(level().value).toBeCloseTo(heard, 5);
  });
  it("does not unpack a file nobody is waiting for", async () => {
    const m = createMusic(); files.hold(mixFile("heavy")); const slow = m.play("heavy"); m.stop(); files.letGo(mixFile("heavy")); await slow; expect(ctx().decoded).toBe(0);
  });
  it("does not start by itself after a sign-out in between", async () => {
    bindAccount(A); await music().play("drive"); music().leave("one"); unbindAccount(); bindAccount(A); music().back("one"); expect(music().snapshot().state).toBe("off");
  });
  it("stops at sign-out", async () => { bindAccount(A); await music().play("drive"); unbindAccount(); expect(music().snapshot().state).toBe("off"); });
  it("says so on a device with no audio engine", async () => {
    vi.stubGlobal("AudioContext", undefined); const m = createMusic(); await m.play("drive"); expect(m.snapshot().state).toBe("failed"); m.stop();
  });
});
