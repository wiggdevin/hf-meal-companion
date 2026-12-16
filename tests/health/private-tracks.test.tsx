// @vitest-environment jsdom
/**
 * Private route preview UI, SVG geometry, and online-only client tests.
 * Uses synthetic tracks only (open water / arbitrary math coordinates) and a contract stub for
 * /api/training/tracks; real backend/database integration is verified separately.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PrivateTracks from "@/components/training/PrivateTracks";
import RouteTrace, {
  projectRouteSegments,
  ROUTE_TRACE_HEIGHT,
  ROUTE_TRACE_PAD,
  ROUTE_TRACE_WIDTH,
} from "@/components/training/RouteTrace";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { exampleTrack, MAX_TRACK_BYTES, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import {
  parseTrackFile,
  parseTrackJson,
  readTrack,
  readTracks,
  saveTrack,
  upsertTrackSummary,
} from "@/lib/training/tracks-client";

const ENDPOINT = "/api/training/tracks";
const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
const WORKOUT_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKOUT_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const WORKOUT_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function makeRideTrack(overrides: Partial<Track> = {}): Track {
  const at = (sec: number) => new Date(Date.UTC(2026, 11, 13, 9, 0, sec)).toISOString();
  return {
    version: 1,
    source: "healthkit",
    id: "99999999-9999-4999-8999-999999999999",
    sport: "ride",
    start: at(0),
    end: at(1800),
    tz: "UTC",
    segments: [
      [
        { lat: 12.345678, lon: -45.678912, at: at(0) },
        { lat: 12.349678, lon: -45.674912, at: at(300) },
        { lat: 12.352678, lon: -45.670912, at: at(600) },
      ],
      [
        { lat: 12.362678, lon: -45.660912, at: at(1200) },
        { lat: 12.368678, lon: -45.654912, at: at(1800) },
      ],
    ],
    ...overrides,
  };
}

type StoredRecord = { workoutId: string; track: Track; summary: TrackSummary };
type RecordedCall = {
  method: string;
  url: string;
  account: string;
  cache: RequestCache | undefined;
  body: unknown;
};

let hA: AccountHandle;
let calls: RecordedCall[];
let storeByAccount: Record<string, StoredRecord[]>;
let nextWorkoutSeq: number;
let intercept: ((res: Response, call: RecordedCall) => Response | Promise<Response>) | null;

function seedTrack(account: string, track: Track, workoutId: string): TrackSummary {
  const summary = trackSummary(track, workoutId);
  (storeByAccount[account] ??= []).push({ workoutId, track, summary });
  return summary;
}

function serveTracks(call: RecordedCall): Response {
  const own = (storeByAccount[call.account] ??= []);
  const url = new URL(call.url, "http://localhost");
  if (call.method === "GET") {
    const workoutId = url.searchParams.get("workoutId");
    if (workoutId) {
      const found = own.find((row) => row.workoutId === workoutId);
      if (!found) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json({ track: found.track });
    }
    return Response.json({ tracks: own.map((row) => row.summary) });
  }
  const incoming = call.body as Track;
  const existing = own.find((row) => row.track.id === incoming.id);
  if (existing) {
    if (existing.track.source !== incoming.source) {
      return Response.json({ error: "source_conflict", message: "Track exists for another source." }, { status: 409 });
    }
    if (JSON.stringify(existing.track) !== JSON.stringify(incoming)) {
      return Response.json({ error: "conflict", message: "Different track already saved with this ID." }, { status: 409 });
    }
    return Response.json({ summary: existing.summary, duplicate: true });
  }
  nextWorkoutSeq += 1;
  const workoutId = `00000000-0000-4000-8000-${String(nextWorkoutSeq).padStart(12, "0")}`;
  const summary = trackSummary(incoming, workoutId);
  own.unshift({ workoutId, track: incoming, summary });
  return Response.json({ summary }, { status: 201 });
}

const lost = () => { throw new TypeError("Failed to fetch"); };
const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });

function holdNext(predicate: (call: RecordedCall) => boolean = () => true) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const prev = intercept;
  intercept = async (res, call) => {
    if (!predicate(call)) return prev ? prev(res, call) : res;
    await gate;
    return res;
  };
  return async () => {
    intercept = prev;
    release();
    await settled();
  };
}

function makeJsonFile(content: string, name = "route.json"): File {
  return new File([content], name, { type: "application/json" });
}

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
  hA = bindAccount(ACCOUNT_A);
  calls = [];
  storeByAccount = {};
  nextWorkoutSeq = 0;
  intercept = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(ENDPOINT)) {
      throw new Error(`Unexpected network request in private-tracks test: ${url}`);
    }
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url,
      account: new Headers(init?.headers).get("x-smc-account") ?? "",
      cache: init?.cache,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const res = serveTracks(call);
    return intercept ? intercept(res, call) : res;
  }));
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RouteTrace", () => {
  it("draws one fitted SVG path per segment with no cross-pause lines, no tiles, and no raw coordinates", () => {
    const ride = makeRideTrack();
    const { container } = render(<RouteTrace segments={ride.segments} />);
    const svg = screen.getByRole("img", { name: "Route trace, 2 segments" });
    const paths = svg.querySelectorAll("path");
    expect(paths).toHaveLength(2);

    // Every segment is a single continuous M...L stroke (never bridging across pauses).
    for (const path of paths) {
      const d = path.getAttribute("d") ?? "";
      expect(d.match(/M/g)).toHaveLength(1);
      const numbers = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      for (let i = 0; i < numbers.length; i += 2) {
        const [x, y] = [numbers[i], numbers[i + 1]];
        expect(x).toBeGreaterThanOrEqual(ROUTE_TRACE_PAD);
        expect(x).toBeLessThanOrEqual(ROUTE_TRACE_WIDTH - ROUTE_TRACE_PAD);
        expect(y).toBeGreaterThanOrEqual(ROUTE_TRACE_PAD);
        expect(y).toBeLessThanOrEqual(ROUTE_TRACE_HEIGHT - ROUTE_TRACE_PAD);
      }
    }

    // No tiles, images, external URLs, network calls, or raw lat/lon strings.
    expect(container.querySelector("image")).toBeNull();
    expect(container.innerHTML).not.toMatch(/https?:\/\//i);
    expect(container.innerHTML).not.toContain("12.345678");
    expect(container.innerHTML).not.toContain("-45.678912");
    expect(calls).toEqual([]);
  });

  it("handles three paused segments, stationary points, antimeridian crossing, and empty input", () => {
    const three = projectRouteSegments([
      [{ lat: 0, lon: 179.99 }, { lat: 0.002, lon: -179.99 }],
      [{ lat: 0.005, lon: -179.98 }, { lat: 0.007, lon: -179.97 }],
      [{ lat: 0.01, lon: -179.96 }, { lat: 0.012, lon: -179.95 }],
    ]);
    expect(three).toHaveLength(3);
    for (const d of three) {
      expect(d).not.toContain("NaN");
      expect(d).not.toContain("Infinity");
    }

    const stationary = projectRouteSegments([[{ lat: 1, lon: 1 }, { lat: 1, lon: 1 }]]);
    expect(stationary).toEqual([`M${ROUTE_TRACE_WIDTH / 2} ${ROUTE_TRACE_HEIGHT / 2} L${ROUTE_TRACE_WIDTH / 2} ${ROUTE_TRACE_HEIGHT / 2}`]);

    render(<RouteTrace segments={[]} />);
    expect(screen.getByRole("img", { name: "Empty route trace" }).querySelectorAll("path")).toHaveLength(0);
  });
});

describe("tracks-client", () => {
  it("validates local JSON text and files including the 2 MiB size limit and CraftRoutes PRIVATE exports", async () => {
    const valid = parseTrackJson(JSON.stringify(exampleTrack()));
    expect(valid.ok).toBe(true);

    expect(parseTrackJson("{not json")).toMatchObject({ ok: false, error: "invalid_json" });
    expect(parseTrackJson(JSON.stringify({ ...exampleTrack(), extra: true }))).toMatchObject({ ok: false, error: "invalid_track" });

    const oversized = new File(["x"], "huge.json", { type: "application/json" });
    Object.defineProperty(oversized, "size", { value: MAX_TRACK_BYTES + 1 });
    expect(await parseTrackFile(oversized)).toMatchObject({ ok: false, error: "too_large" });

    const personal = new File([JSON.stringify(exampleTrack())], "PRIVATE-recorder-run-2026-12-13-1234ABCD.json");
    expect(await parseTrackFile(personal)).toMatchObject({ ok: true });
    expect(calls).toEqual([]);
  });

  it.each<[string, () => Response]>([
    ["missing tracks field", () => Response.json({})],
    ["not JSON", () => new Response("<html>")],
    ["server error", () => Response.json({}, { status: 503 })],
    ["one unreadable summary row", () => Response.json({
      tracks: [trackSummary(exampleTrack(), WORKOUT_1), { bad: true }],
    })],
    ["network failure", lost],
  ])("readTracks treats %s as failed without dropping rows", async (_what, makeRes) => {
    intercept = () => makeRes();
    expect(await readTracks(hA)).toEqual({ state: "failed" });
  });

  it("readTrack sends no-store and classifies 404, malformed track, and offline", async () => {
    expect(await readTrack(hA, WORKOUT_1)).toEqual({ state: "not_found" });
    expect(calls[0]).toMatchObject({ method: "GET", url: `${ENDPOINT}?workoutId=${WORKOUT_1}`, cache: "no-store" });

    intercept = () => Response.json({ track: { version: 1 } });
    expect(await readTrack(hA, WORKOUT_1)).toEqual({ state: "failed" });

    online(false);
    expect(await readTrack(hA, WORKOUT_1)).toEqual({ state: "offline" });
  });

  it("saveTrack classifies 409 source and conflict codes, 413, 422, mismatched echo, and deduplicates summaries", async () => {
    const sample = exampleTrack();

    intercept = () => Response.json({ error: "healthkit_source_missing" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "healthkit_source_missing" });

    intercept = () => Response.json({ error: "healthkit_source_ambiguous" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "healthkit_source_ambiguous" });

    intercept = () => Response.json({ error: "source_conflict" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "source_conflict" });

    intercept = () => Response.json({ error: "track_conflict" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "track_conflict" });

    intercept = () => Response.json({ error: "workout_deleted" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "workout_deleted" });

    intercept = () => Response.json({ error: "conflict" }, { status: 409 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason: "conflict" });

    intercept = () => Response.json({ error: "body_too_large" }, { status: 413 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "too_large" });

    intercept = () => Response.json({ error: "invalid" }, { status: 422 });
    expect(await saveTrack(hA, sample)).toEqual({ state: "invalid" });

    intercept = () => Response.json({ summary: trackSummary(makeRideTrack(), WORKOUT_2) });
    expect(await saveTrack(hA, sample)).toEqual({ state: "failed" });

    const s1 = trackSummary(sample, WORKOUT_1);
    const s2 = trackSummary(makeRideTrack(), WORKOUT_2);
    expect(upsertTrackSummary([s1, s2], s1)).toEqual([s1, s2].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)));
    const otherSource = { ...s1, workoutId: WORKOUT_2, source: "healthkit" as const };
    expect(upsertTrackSummary([otherSource], s1)).toEqual([s1, otherSource]);
  });
});

describe("PrivateTracks UI", () => {
  it("loads nothing until opened, displays the privacy notice, and never caches across opens", async () => {
    render(<PrivateTracks h={hA} />);
    await settled();
    expect(calls).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByText("No private routes yet");
    expect(screen.getByText(/Routes stay private to your account, draw locally with no map tiles/i)).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "GET", url: ENDPOINT, account: ACCOUNT_A, cache: "no-store" });
    expect(localStorage.length).toBe(0);

    // Close, seed a route on the server, and reopen: must re-read fresh without cache.
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    seedTrack(ACCOUNT_A, exampleTrack(), WORKOUT_1);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByRole("button", { name: /Preview Run route/i });
    expect(calls.filter((c) => c.method === "GET" && c.url === ENDPOINT)).toHaveLength(2);
    expect(localStorage.length).toBe(0);
  });

  it("previews the example route read-only without saving, while imported files save on confirmation and keep one row on replay", async () => {
    render(<PrivateTracks h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByText("No private routes yet");

    fireEvent.click(screen.getByRole("button", { name: "Preview example route" }));
    await screen.findByRole("heading", { name: "Preview example route" });

    // Accessible sport, distance, duration, source, and 2-segment SVG (no cross-pause line).
    const preview = screen.getByRole("region", { name: "Import route preview" });
    const svg = within(preview).getByRole("img", { name: /Run route trace, .*, 16 min 8 s, Recorder, 2 segments/i });
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(within(preview).getByText("Run")).toBeTruthy();
    expect(within(preview).getByText("16 min 8 s")).toBeTruthy();
    expect(within(preview).getByText("Recorder")).toBeTruthy();
    expect(within(preview).getByText(/Example routes are not saved to your account/i)).toBeTruthy();
    expect(within(preview).queryByRole("button", { name: "Save" })).toBeNull();
    expect(preview.textContent).not.toContain("0.003");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    // Closing the example preview writes nothing to /api/training/tracks.
    fireEvent.click(within(preview).getByRole("button", { name: "Close preview" }));
    await screen.findByText("No private routes yet");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(storeByAccount[ACCOUNT_A]).toEqual([]);

    // Importing a real file previews without saving; Cancel saves nothing.
    const runFile = () => makeJsonFile(JSON.stringify(exampleTrack()), "run.json");
    fireEvent.change(screen.getByLabelText("Import route JSON file"), { target: { files: [runFile()] } });
    await screen.findByRole("heading", { name: "Preview route" });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("No private routes yet");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    // Import again and explicitly Save.
    fireEvent.change(screen.getByLabelText("Import route JSON file"), { target: { files: [runFile()] } });
    await screen.findByRole("heading", { name: "Preview route" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Run route saved.");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    // Replay the exact same imported file: duplicate server response still produces only ONE row.
    fireEvent.change(screen.getByLabelText("Import route JSON file"), { target: { files: [runFile()] } });
    await screen.findByRole("heading", { name: "Preview route" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Run route saved.");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(storeByAccount[ACCOUNT_A]).toHaveLength(1);
  });

  it("imports a HealthKit ride JSON file via preview before saving and rejects bad files locally", async () => {
    render(<PrivateTracks h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByText("No private routes yet");

    const fileInput = screen.getByLabelText("Import route JSON file");

    // Invalid JSON rejected locally without POST.
    fireEvent.change(fileInput, { target: { files: [makeJsonFile("{bad")] } });
    await screen.findByText("That file is not valid JSON.");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    // Oversized file rejected locally without POST.
    const big = makeJsonFile("{}", "big.json");
    Object.defineProperty(big, "size", { value: MAX_TRACK_BYTES + 1 });
    fireEvent.change(fileInput, { target: { files: [big] } });
    await screen.findByText("That file is larger than the 2 MiB limit.");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    // Valid HealthKit ride file enters explicit preview with zero POSTs.
    const ride = makeRideTrack();
    fireEvent.change(fileInput, { target: { files: [makeJsonFile(JSON.stringify(ride), "ride.json")] } });
    await screen.findByRole("heading", { name: "Preview route" });
    const preview = screen.getByRole("region", { name: "Import route preview" });
    const svg = within(preview).getByRole("img", { name: /Ride route trace, .*, 30 min, Apple Health, 2 segments/i });
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(within(preview).getByText("Ride")).toBeTruthy();
    expect(within(preview).getByText("Apple Health")).toBeTruthy();
    expect(within(preview).getByText("30 min")).toBeTruthy();
    expect(preview.innerHTML).not.toContain("12.345678");
    expect(preview.innerHTML).not.toContain("-45.678912");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    // Save sends the raw Track JSON.
    fireEvent.click(within(preview).getByRole("button", { name: "Save" }));
    await screen.findByText("Ride route saved.");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual(ride);
  });

  it("selects a saved track for on-demand preview and drops stale responses when switching selection", async () => {
    const run = exampleTrack();
    const ride = makeRideTrack();
    seedTrack(ACCOUNT_A, run, WORKOUT_1);
    seedTrack(ACCOUNT_A, ride, WORKOUT_2);

    render(<PrivateTracks h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByRole("button", { name: /Preview Run route/i });

    // Hold the Run detail response while switching to the Ride track.
    const releaseRun = holdNext((c) => c.url.includes(WORKOUT_1));
    fireEvent.click(screen.getByRole("button", { name: /Preview Run route/i }));
    await screen.findByText("Loading route trace…");

    fireEvent.click(screen.getByRole("button", { name: /Preview Ride route/i }));
    const savedPreview = await screen.findByRole("region", { name: "Saved route preview" });
    await within(savedPreview).findByRole("img", { name: /Ride route trace, .*, 30 min, Apple Health, 2 segments/i });

    // Releasing the earlier Run response must NOT overwrite the currently selected Ride preview.
    await releaseRun();
    expect(within(savedPreview).getByRole("img", { name: /Ride route trace/i }).querySelectorAll("path")).toHaveLength(2);
    expect(within(savedPreview).queryByText("Recorder")).toBeNull();
    expect(savedPreview.innerHTML).not.toContain("12.345678");
  });

  it("handles list failures, detail failures, save failures, retries, double-taps, and 409 source/content conflicts", async () => {
    // 1. List read failure + retry.
    intercept = lost;
    render(<PrivateTracks h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByText("Private routes couldn't be read");

    intercept = null;
    seedTrack(ACCOUNT_A, makeRideTrack(), WORKOUT_2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: /Preview Ride route/i });

    // 2. Saved track detail read failure + retry.
    intercept = () => Response.json({}, { status: 503 });
    fireEvent.click(screen.getByRole("button", { name: /Preview Ride route/i }));
    await screen.findByText("This route couldn't be loaded");
    intercept = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("img", { name: /Ride route trace/i });

    // 3. Save network failure keeps preview; retry replays the same Track and saves once.
    fireEvent.change(screen.getByLabelText("Import route JSON file"), {
      target: { files: [makeJsonFile(JSON.stringify(exampleTrack()), "run.json")] },
    });
    await screen.findByRole("heading", { name: "Preview route" });
    intercept = lost;
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("We couldn't confirm that this route was saved");

    // Double-tap while in flight sends only one POST.
    intercept = null;
    const releasePost = holdNext((c) => c.method === "POST");
    const saveBtn = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    await releasePost();
    await screen.findByText("Run route saved.");
    const examplePosts = calls.filter((c) => c.method === "POST");
    expect(examplePosts).toHaveLength(2);
    expect(examplePosts[1].body).toEqual(examplePosts[0].body);

    // 4. 409 Apple Health source missing.
    const fileInput = screen.getByLabelText("Import route JSON file");
    const wrongSource = { ...exampleTrack(), source: "healthkit" as const };
    fireEvent.change(fileInput, { target: { files: [makeJsonFile(JSON.stringify(wrongSource))] } });
    await screen.findByRole("heading", { name: "Preview route" });
    intercept = () => Response.json({ error: "healthkit_source_missing" }, { status: 409 });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Apple Health source needed");

    // 4b. 409 source conflict (same ID, different source).
    intercept = null;
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("This route conflicts with your connected source");
    expect(storeByAccount[ACCOUNT_A].find((r) => r.track.id === wrongSource.id)?.track.source).toBe("recorder");

    // 5. 409 content conflict (same ID and source, different route).
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const edited = { ...exampleTrack(), sport: "ride" as const };
    fireEvent.change(screen.getByLabelText("Import route JSON file"), {
      target: { files: [makeJsonFile(JSON.stringify(edited))] },
    });
    await screen.findByRole("heading", { name: "Preview route" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Your account already holds a different route for this activity");

    // 6. 409 account_mismatch leaves preview usable.
    intercept = () => Response.json({ error: "account_mismatch" }, { status: 409 });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("We couldn't confirm that this route was saved");
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);

    // 7. Offline save sends nothing and preserves preview.
    intercept = null;
    const netLine = online(false);
    const postsBefore = calls.filter((c) => c.method === "POST").length;
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saving a route needs a connection");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(postsBefore);
    netLine.mockRestore();
  });

  it("leaks nothing across account switches, including delayed responses and open previews", async () => {
    seedTrack(ACCOUNT_A, exampleTrack(), WORKOUT_1);
    seedTrack(ACCOUNT_B, makeRideTrack(), WORKOUT_B);

    const { rerender } = render(<PrivateTracks h={hA} />);
    const releaseA = holdNext((c) => c.account === ACCOUNT_A);
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByText("Reading your private routes…");

    // Switch to account B before A's response resolves.
    let hB!: AccountHandle;
    await act(async () => {
      unbindAccount();
      hB = bindAccount(ACCOUNT_B);
    });
    rerender(<PrivateTracks h={hB} />);
    await releaseA();

    // Nothing from account A is rendered.
    expect(screen.queryByText(/Recorder/)).toBeNull();
    expect(screen.queryByText(/Run ·/)).toBeNull();

    // Opening under account B reads only account B's route.
    fireEvent.click(screen.getByRole("button", { name: "Private routes" }));
    await screen.findByRole("button", { name: /Preview Ride route/i });
    expect(screen.queryByText(/Recorder/)).toBeNull();
    expect(calls.map((c) => c.account)).toEqual([ACCOUNT_A, ACCOUNT_B]);

    // Open a preview under account B, then unbind: the preview vanishes immediately.
    fireEvent.click(screen.getByRole("button", { name: "Preview example route" }));
    await screen.findByRole("heading", { name: "Preview example route" });
    await act(async () => { unbindAccount(); });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Preview example route" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Private routes" })).toBeNull();
  });
});
