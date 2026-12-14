/**
 * Local Craft coach activity reads (lib/coach/craft-activity.ts): first-class ride sessions in
 * recent/day reads, keeping rides distinct from runs and tracks, with no run confusion.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCraftActivity } from "@/lib/coach/craft-activity";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { exampleTrack, trackSummary } from "@/lib/training/track";

const OWNER = "11111111-1111-4111-8111-111111111111";
const RIDE_SESSION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_SESSION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LIFT_SESSION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RIDE_TRACK_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RUN_TRACK_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

type RecentRow = { id: string; kind: "lift" | "run" | "ride"; title: string | null; startedAt: string; tz: string };
type DaySession = {
  id: string; kind: "lift" | "run" | "ride"; status: string; distanceM: number | null;
  sets: { exercise: string; done: boolean }[];
};

let h: AccountHandle;
let recentRows: RecentRow[];
let daySessions: DaySession[];
let tracks: ReturnType<typeof trackSummary>[];
const requests: string[] = [];

const rideRow = (over: Partial<RecentRow> = {}): RecentRow => ({
  id: RIDE_SESSION_ID, kind: "ride", title: null, startedAt: "2026-12-13T18:00:00.000Z", tz: "America/Los_Angeles", ...over,
});
const runRow = (over: Partial<RecentRow> = {}): RecentRow => ({
  id: RUN_SESSION_ID, kind: "run", title: "Easy jog", startedAt: "2026-12-13T16:00:00.000Z", tz: "America/Los_Angeles", ...over,
});
const liftRow = (over: Partial<RecentRow> = {}): RecentRow => ({
  id: LIFT_SESSION_ID, kind: "lift", title: "Upper", startedAt: "2026-12-13T14:00:00.000Z", tz: "America/Los_Angeles", ...over,
});

beforeEach(() => {
  h = bindAccount(OWNER);
  requests.length = 0;
  recentRows = [rideRow(), runRow(), liftRow()];
  daySessions = [
    { id: RIDE_SESSION_ID, kind: "ride", status: "finished", distanceM: 25_000, sets: [] },
    { id: RUN_SESSION_ID, kind: "run", status: "finished", distanceM: 5_000, sets: [] },
    { id: LIFT_SESSION_ID, kind: "lift", status: "finished", distanceM: null, sets: [{ exercise: "Row", done: true }] },
  ];
  tracks = [
    trackSummary({ ...exampleTrack(), sport: "ride" }, RIDE_TRACK_ID),
    trackSummary({ ...exampleTrack(), sport: "run" }, RUN_TRACK_ID),
  ];

  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    if (url === "/api/training/sessions") return Response.json({ recent: recentRows });
    if (url === "/api/prototype/day?date=2026-12-13") {
      return Response.json({ accountId: OWNER, date: "2026-12-13", training: { sessions: daySessions } });
    }
    if (url === "/api/prototype/tracks") return Response.json({ tracks });
    if (url === "/api/prototype/shares" && init?.method === "POST") {
      const { draft } = JSON.parse(String(init.body));
      const sport = draft.id === RIDE_TRACK_ID ? "ride" : "run";
      return Response.json({
        preview: { owner: "craft_owner", viewer: draft.viewer, kind: sport, exercises: [], segments: [], distanceM: 4000 },
        revision: "a".repeat(64),
      });
    }
    return new Response(null, { status: 404 });
  }));
});

afterEach(() => {
  unbindAccount();
  vi.unstubAllGlobals();
});

describe("Coach Craft activity reads with rides", () => {
  it("lists ride sessions alongside ride tracks, never mixes in runs, and uses Ride labels", async () => {
    const result = await readCraftActivity(h, { action: "show", kind: "ride" }, undefined, "km", new AbortController().signal);
    expect(result.state).toBe("choose");
    if (result.state !== "choose") return;
    expect(result.choices.map((c) => [c.kind, c.source, c.id])).toEqual([
      ["ride", "session", RIDE_SESSION_ID],
      ["ride", "track", RIDE_TRACK_ID],
    ]);
    expect(result.choices[0].label).toMatch(/^Ride · /);
    expect(result.choices[0].label).not.toMatch(/\brun\b/i);
  });

  it("keeps run reads free of ride sessions and still parses recent/day payloads containing rides", async () => {
    const runs = await readCraftActivity(h, { action: "show", kind: "run" }, undefined, "km", new AbortController().signal);
    expect(runs.state).toBe("choose");
    if (runs.state !== "choose") return;
    expect(runs.choices.map((c) => [c.kind, c.source, c.id])).toEqual([
      ["run", "session", RUN_SESSION_ID],
      ["run", "track", RUN_TRACK_ID],
    ]);

    const lift = await readCraftActivity(h, { action: "show", kind: "lift" }, undefined, "km", new AbortController().signal);
    expect(lift).toMatchObject({ state: "summary", ref: { kind: "lift", id: LIFT_SESSION_ID }, detail: "1 completed set · Row" });
  });

  it("summarizes a ride session from the day read with its distance (or unknown), never sets", async () => {
    tracks = [];
    const withDist = await readCraftActivity(h, { action: "show", kind: "ride" }, undefined, "km", new AbortController().signal);
    expect(withDist).toMatchObject({
      state: "summary",
      ref: { kind: "ride", source: "session", id: RIDE_SESSION_ID },
      detail: "25 km",
    });

    daySessions[0].distanceM = null;
    const noDist = await readCraftActivity(h, { action: "show", kind: "ride" }, undefined, "km", new AbortController().signal);
    expect(noDist).toMatchObject({
      state: "summary",
      ref: { kind: "ride", source: "session", id: RIDE_SESSION_ID },
      detail: "Distance wasn’t recorded.",
    });
  });

  it("refuses sharing a ride session without a saved route using ride wording, while allowing ride tracks", async () => {
    const rideSessionRef = { kind: "ride" as const, source: "session" as const, id: RIDE_SESSION_ID, label: "Ride" };
    const sessionShare = await readCraftActivity(
      h, { action: "share", kind: "ride", viewer: "craft_viewer" }, rideSessionRef, "km", new AbortController().signal,
    );
    expect(sessionShare).toEqual({
      state: "notice",
      text: "Only rides with a saved route can be shared here.",
    });

    const rideTrackRef = { kind: "ride" as const, source: "track" as const, id: RIDE_TRACK_ID, label: "Ride track" };
    const trackShare = await readCraftActivity(
      h, { action: "share", kind: "ride", viewer: "craft_viewer" }, rideTrackRef, "km", new AbortController().signal,
    );
    expect(trackShare).toMatchObject({
      state: "preview",
      ref: { kind: "ride", source: "track", id: RIDE_TRACK_ID },
      share: { preview: { kind: "ride", viewer: "craft_viewer" } },
    });
  });

  it("rejects a mismatched kind between recent and day reads for the same session id", async () => {
    tracks = [];
    daySessions[0].kind = "run";
    await expect(
      readCraftActivity(h, { action: "show", kind: "ride" }, undefined, "km", new AbortController().signal),
    ).rejects.toThrow("Session changed");
  });
});
