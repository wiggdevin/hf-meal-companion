// @vitest-environment jsdom
/** Music on the real live lift: one tap to start, every mix in the sheet, and a playlist of their own. */
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sceneOf } from "@/components/training/studio/MusicBar";
import type { IntervalTimerState } from "@/lib/training/device-prefs";
import { music } from "@/lib/training/music";
import type { TrainingSession } from "@/lib/training/schema";
import { useFakeMusic } from "@/tests/fixtures/fake-music";
import { button, figures, lift, setUpScreen, tap, type, wait } from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
let files: ReturnType<typeof useFakeMusic>;
beforeEach(() => {
  files = useFakeMusic(); const rest = globalThis.fetch;
  vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => (String(input).startsWith("/training-music/") ? files.answer(String(input)) : rest(input, init))) as typeof fetch);
});
afterEach(() => { act(() => { music().stop(); }); });
const dialog = () => screen.findByRole("dialog");

it("starts and stops from the bar, and remembers the mix chosen", async () => {
  await lift(); await tap("Play Heavy"); await button("Pause Heavy"); await screen.findByText("120 BPM");
  await tap("Music"); await tap(/Sprint/); await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("button", { name: /Sprint/ }).getAttribute("aria-pressed")).toBe("true"));
  await tap("Close"); await tap("Pause Sprint"); await button("Play Sprint"); expect(music().snapshot().state).toBe("paused");
});
it("keeps a playlist link and opens it in its own app", async () => {
  await lift(); await tap("Music"); await type("Playlist link", "my playlist"); await screen.findByText(/isn't a link from a music app we know/);
  await type("Playlist link", "https://open.spotify.com/playlist/abc"); await tap("Keep this playlist");
  const open = await within(await dialog()).findByRole("link", { name: "Open in Spotify" });
  expect([open.getAttribute("href"), open.getAttribute("target"), open.getAttribute("rel")]).toEqual(["https://open.spotify.com/playlist/abc", "_blank", "noopener noreferrer"]);
});
it("says so when the mix cannot be fetched", async () => {
  files.broken.add("/training-music/heavy-v1.m4a"); await lift(); await tap("Play Heavy"); await screen.findByText("Didn't play. Try again"); await button("Play Heavy");
  await tap("Music"); const sheet = await dialog(); await tap(/Iron/); await within(sheet).findByText("Playing"); files.broken.add("/training-music/calm-v1.m4a");
  await tap(/Cool down/); expect((await within(sheet).findByText(/Couldn't get Cool down/)).getAttribute("role")).toBe("status");
});
it("goes soft for a rest, says so, and stops saying it the moment the rest runs out", async () => {
  const session = (over: object) => ({ status: "active", rest: null, ...over }) as unknown as TrainingSession;
  const phase = (over: object) => ({ phase: "rest", round: 1, totalRounds: 3, workSeconds: 40, restSeconds: 20, phaseSeconds: 20, endsAt: new Date(5000).toISOString(), ...over }) as IntervalTimerState;
  expect(sceneOf(session({}), null)).toEqual({ kind: "lift" }); expect(sceneOf(session({ status: "paused" }), phase({}))).toEqual({ kind: "hold" });
  expect(sceneOf(session({ rest: { endsAt: new Date(9000).toISOString() } }), null)).toEqual({ kind: "rest", endsAt: 9000 });
  expect(sceneOf(session({}), phase({}))).toEqual({ kind: "rest", endsAt: 5000 }); expect(sceneOf(session({}), phase({ phase: "work" }))).toEqual({ kind: "lift" });
  expect(sceneOf(session({}), phase({ pausedLeftSeconds: 4 }))).toEqual({ kind: "hold" });
  await lift(); await tap("Play Heavy"); await screen.findByText("120 BPM"); await figures("100", "5"); await tap(/^Complete set/);
  await screen.findByText("Soft for rest"); await wait(5); await screen.findByText("120 BPM");
});
