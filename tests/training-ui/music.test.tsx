// @vitest-environment jsdom
/** Music on the real live lift: one tap to start, every mix in the sheet, and a playlist of their own. */
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { music } from "@/lib/training/music";
import { useFakeMusic } from "@/tests/fixtures/fake-music";
import { button, lift, setUpScreen, tap, type } from "@/tests/fixtures/jados-health/training-screen";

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
  files.broken.add("/training-music/heavy-v1.m4a"); await lift(); await tap("Play Heavy"); await screen.findByText("Couldn't play. Tap to try again"); await button("Play Heavy");
});
