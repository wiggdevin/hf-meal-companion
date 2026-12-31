// @vitest-environment jsdom
/** Private route preview UI, SVG geometry, and online-only client against a stub of /api/training/tracks. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import PrivateTracks from "@/components/training/PrivateTracks";
import RouteTrace, {
  projectRouteSegments, ROUTE_TRACE_HEIGHT, ROUTE_TRACE_PAD, ROUTE_TRACE_WIDTH,
} from "@/components/training/RouteTrace";
import { unbindAccount, type AccountHandle } from "@/lib/device/account";
import { rememberTrainingPrefs } from "@/lib/training/device-prefs";
import { exampleTrack, MAX_TRACK_BYTES, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import {
  parseTrackFile, parseTrackJson, readTrack, readTracks, saveTrack, upsertTrackSummary,
} from "@/lib/training/tracks-client";
import { ACCOUNT_A, ACCOUNT_B, createFetchStub, ID_A, ID_B, ID_C, jsonRes, lost } from "./_body_fixtures";
import {
  changeFiles, clickBtn, clickIn, goneRole, goneText, holdSettled, seesAll,
  setOnline, settled, setupDomTest, switchAccountTo, teardownDomTest,
} from "./_body_harness";

const ENDPOINT = "/api/training/tracks";
const makeRideTrack = (overrides: Partial<Track> = {}): Track => {
  const at = (sec: number) => new Date(Date.UTC(2026, 11, 13, 9, 0, sec)).toISOString();
  return {
    version: 1, source: "healthkit", id: "99999999-9999-4999-8999-999999999999", sport: "ride",
    start: at(0), end: at(1800), tz: "UTC",
    segments: [
      [{ lat: 12.345678, lon: -45.678912, at: at(0) }, { lat: 12.349678, lon: -45.674912, at: at(300) },
        { lat: 12.352678, lon: -45.670912, at: at(600) }],
      [{ lat: 12.362678, lon: -45.660912, at: at(1200) }, { lat: 12.368678, lon: -45.654912, at: at(1800) }],
    ],
    ...overrides,
  };
};
const jsonFile = (content: string, name = "route.json") => new File([content], name, { type: "application/json" });
const upload = (data: Track | string, name = "run.json") =>
  changeFiles("Import route JSON file", [jsonFile(typeof data === "string" ? data : JSON.stringify(data), name)]);
const uploadPreview = async (data: Track, name = "run.json") => {
  upload(data, name);
  await screen.findByRole("heading", { name: "Preview route" });
};

let hA: AccountHandle;
let store: Record<string, { workoutId: string; track: Track; summary: TrackSummary }[]>;
let seq: number;
const seed = (account: string, track: Track, workoutId: string) => {
  const summary = trackSummary(track, workoutId);
  (store[account] ??= []).push({ workoutId, track, summary });
};
const stub = createFetchStub<Track>(ENDPOINT, (call) => {
  const own = (store[call.account] ??= []);
  if (call.method === "GET") {
    const workoutId = new URL(call.url, "http://localhost").searchParams.get("workoutId");
    if (!workoutId) return jsonRes({ tracks: own.map((r) => r.summary) });
    const found = own.find((r) => r.workoutId === workoutId);
    return found ? jsonRes({ track: found.track }) : jsonRes({ error: "not_found" }, 404);
  }
  const incoming = call.body!;
  const existing = own.find((r) => r.track.id === incoming.id);
  if (existing) {
    if (existing.track.source !== incoming.source) return jsonRes({ error: "source_conflict", message: "Other source." }, 409);
    if (JSON.stringify(existing.track) !== JSON.stringify(incoming)) return jsonRes({ error: "conflict", message: "Diff." }, 409);
    return jsonRes({ summary: existing.summary, duplicate: true });
  }
  const summary = trackSummary(incoming, `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`);
  own.unshift({ workoutId: summary.workoutId, track: incoming, summary });
  return jsonRes({ summary }, 201);
});
const posts = () => stub.calls.filter((c) => c.method === "POST");
const saveSee = async (msg: string) => { clickBtn("Save"); await screen.findByText(msg); };
const openTracks = async (expectText: string | RegExp = "No private routes yet") => {
  const view = render(<PrivateTracks h={hA} />);
  clickBtn("Private routes");
  await screen.findByText(expectText);
  return view;
};
const expectTrace = (root: HTMLElement, name: RegExp, texts: (string | RegExp)[], hidden: string[]) => {
  expect(within(root).getByRole("img", { name }).querySelectorAll("path")).toHaveLength(2);
  seesAll(texts, root);
  for (const s of hidden) expect(root.innerHTML).not.toContain(s);
};

beforeEach(() => { hA = setupDomTest(ACCOUNT_A); store = {}; seq = 0; stub.reset(); stub.install(); });
afterEach(teardownDomTest);

/** A browser takes the focus off a button once it is disabled. jsdom leaves it there, and ignores blur() on it. */
const dropFocus = () => { const gone = document.body.appendChild(document.createElement("button")); act(() => { gone.focus(); gone.remove(); }); };

describe("a route file not saved yet, after another tab of the app was opened", () => {
  const back = () => { const view = render(<PrivateTracks h={hA} />); clickBtn("Private routes"); return view; };
  it("is still there to save, next to the routes already saved, and gone once saved", async () => {
    seed(ACCOUNT_A, makeRideTrack({ id: ID_B }), ID_C);
    const view = await openTracks(/Ride/); await uploadPreview(exampleTrack()); view.unmount();
    const again = back(); await screen.findByRole("heading", { name: "Preview route" }); expect(posts()).toHaveLength(0);
    clickBtn("Save"); await screen.findByText(/route saved\./); expect(posts()).toHaveLength(1);
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2)); again.unmount();
    back(); await screen.findByRole("button", { name: "Import route JSON" }); goneRole("heading", "Preview route");
  });
  it("waits for a save still on its way, then shows the route as saved", async () => {
    seed(ACCOUNT_A, makeRideTrack({ id: ID_B }), ID_C);
    const view = await openTracks(/Ride/); await uploadPreview(exampleTrack());
    const release = holdSettled(stub, (c) => c.method === "POST");
    clickBtn("Save"); view.unmount(); back(); await screen.findByRole("heading", { name: "Preview route" });
    for (const name of [/^Save/, "Cancel"]) expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    await release(); await screen.findByText("Run route saved."); goneRole("heading", "Preview route");
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2)); expect(posts()).toHaveLength(1);
  });
  it("says so when a save still on its way fails", async () => {
    const view = await openTracks(); await uploadPreview(makeRideTrack());
    const release = holdSettled(stub, (c) => c.method === "POST", { answer: () => jsonRes({}, 503) });
    clickBtn("Save"); view.unmount(); back(); await release();
    await screen.findByText("We couldn't confirm that this route was saved");
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
  });
  it("is dropped by Cancel, and by a change of sign-in", async () => {
    const view = await openTracks(); await uploadPreview(makeRideTrack()); clickBtn("Cancel"); view.unmount();
    const again = back(); await screen.findByText("No private routes yet"); goneRole("heading", "Preview route");
    await uploadPreview(makeRideTrack()); again.unmount(); await switchAccountTo(ACCOUNT_B); hA = await switchAccountTo(ACCOUNT_A); back();
    await screen.findByText("No private routes yet"); goneRole("heading", "Preview route");
  });
});

describe("the keyboard when an answer comes in", () => {
  it("stays where someone who has moved on put it during a save", async () => {
    render(<button type="button">Elsewhere</button>);
    await openTracks(); await uploadPreview(makeRideTrack());
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    const release = holdSettled(stub, (c) => c.method === "POST", { eager: true });
    clickBtn("Save"); elsewhere.focus(); await release();
    await screen.findByText("Ride route saved."); expect(document.activeElement).toBe(elsewhere);
  });
});

describe("RouteTrace", () => {
  it("draws one fitted SVG path per segment with no cross-pause lines, no tiles, and no raw coords", () => {
    const { container } = render(<RouteTrace segments={makeRideTrack().segments} />);
    const paths = screen.getByRole("img", { name: "Route trace, 2 segments" }).querySelectorAll("path");
    expect(paths).toHaveLength(2);
    for (const path of paths) {
      const d = path.getAttribute("d") ?? "";
      expect(d.match(/M/g)).toHaveLength(1);
      const nums = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      for (let i = 0; i < nums.length; i += 2) {
        expect(nums[i]).toBeGreaterThanOrEqual(ROUTE_TRACE_PAD);
        expect(nums[i]).toBeLessThanOrEqual(ROUTE_TRACE_WIDTH - ROUTE_TRACE_PAD);
        expect(nums[i + 1]).toBeGreaterThanOrEqual(ROUTE_TRACE_PAD);
        expect(nums[i + 1]).toBeLessThanOrEqual(ROUTE_TRACE_HEIGHT - ROUTE_TRACE_PAD);
      }
    }
    expect(container.querySelector("image")).toBeNull();
    expect(container.innerHTML).not.toMatch(/https?:\/\//i);
    for (const raw of ["12.345678", "-45.678912"]) expect(container.innerHTML).not.toContain(raw);
    expect(stub.calls).toEqual([]);
  });
  it("handles three paused segments, stationary points, antimeridian crossing, and empty input", () => {
    const three = projectRouteSegments([
      [{ lat: 0, lon: 179.99 }, { lat: 0.002, lon: -179.99 }],
      [{ lat: 0.005, lon: -179.98 }, { lat: 0.007, lon: -179.97 }],
      [{ lat: 0.01, lon: -179.96 }, { lat: 0.012, lon: -179.95 }],
    ]);
    expect(three).toHaveLength(3);
    for (const d of three) { expect(d).not.toContain("NaN"); expect(d).not.toContain("Infinity"); }
    expect(projectRouteSegments([[{ lat: 1, lon: 1 }, { lat: 1, lon: 1 }]]))
      .toEqual([`M${ROUTE_TRACE_WIDTH / 2} ${ROUTE_TRACE_HEIGHT / 2} L${ROUTE_TRACE_WIDTH / 2} ${ROUTE_TRACE_HEIGHT / 2}`]);
    render(<RouteTrace segments={[]} />);
    expect(screen.getByRole("img", { name: "Empty route trace" }).querySelectorAll("path")).toHaveLength(0);
  });
});

describe("tracks-client", () => {
  it("validates local JSON/files, readTracks errors, readTrack, saveTrack statuses, and summary dedupe", async () => {
    expect(parseTrackJson(JSON.stringify(exampleTrack())).ok).toBe(true);
    expect(parseTrackJson("{not json")).toMatchObject({ ok: false, error: "invalid_json" });
    expect(parseTrackJson(JSON.stringify({ ...exampleTrack(), extra: true }))).toMatchObject({ ok: false, error: "invalid_track" });
    const oversized = jsonFile("x", "huge.json");
    Object.defineProperty(oversized, "size", { value: MAX_TRACK_BYTES + 1 });
    expect(await parseTrackFile(oversized)).toMatchObject({ ok: false, error: "too_large" });
    expect(await parseTrackFile(jsonFile(JSON.stringify(exampleTrack()), "PRIVATE-recorder-run-2026-12-13-1234ABCD.json")))
      .toMatchObject({ ok: true });
    expect(stub.calls).toEqual([]);
    const badLists = [
      () => jsonRes({}), () => new Response("<html>"), () => jsonRes({}, 503), lost,
      () => jsonRes({ tracks: [trackSummary(exampleTrack(), ID_A), { bad: true }] }),
    ];
    for (const makeRes of badLists) {
      stub.intercept = () => makeRes();
      expect(await readTracks(hA)).toEqual({ state: "failed" });
    }
    stub.intercept = null;
    expect(await readTrack(hA, ID_A)).toEqual({ state: "not_found" });
    expect(stub.calls.at(-1)).toMatchObject({ method: "GET", url: `${ENDPOINT}?workoutId=${ID_A}`, cache: "no-store" });
    stub.intercept = () => jsonRes({ track: { version: 1 } });
    expect(await readTrack(hA, ID_A)).toEqual({ state: "failed" });
    setOnline(false);
    expect(await readTrack(hA, ID_A)).toEqual({ state: "offline" });
    setOnline(true);
    const sample = exampleTrack();
    for (const reason of ["healthkit_source_missing", "healthkit_source_ambiguous", "source_conflict",
      "track_conflict", "workout_deleted", "conflict"]) {
      stub.intercept = () => jsonRes({ error: reason }, 409);
      expect(await saveTrack(hA, sample)).toEqual({ state: "conflict", reason });
    }
    for (const [code, error, state] of [[413, "body_too_large", "too_large"], [422, "invalid", "invalid"]] as const) {
      stub.intercept = () => jsonRes({ error }, code);
      expect(await saveTrack(hA, sample)).toEqual({ state });
    }
    stub.intercept = () => jsonRes({ summary: trackSummary(makeRideTrack(), ID_B) });
    expect(await saveTrack(hA, sample)).toEqual({ state: "failed" });
    const [s1, s2] = [trackSummary(sample, ID_A), trackSummary(makeRideTrack(), ID_B)];
    expect(upsertTrackSummary([s1, s2], s1)).toEqual([s1, s2].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)));
    const otherSource = { ...s1, workoutId: ID_B, source: "healthkit" as const };
    expect(upsertTrackSummary([otherSource], s1)).toEqual([s1, otherSource]);
  });
});

describe("PrivateTracks UI", () => {
  it("loads lazily with no-store, previews example/import read-only, saves on confirm, and dedupes", async () => {
    render(<PrivateTracks h={hA} />);
    await settled();
    expect(stub.calls).toEqual([]);
    clickBtn("Private routes");
    await screen.findByText("No private routes yet");
    seesAll([/Routes stay private to your account, draw locally with no map tiles/i]);
    expect(stub.calls[0]).toMatchObject({ method: "GET", url: ENDPOINT, account: ACCOUNT_A, cache: "no-store" });
    expect([stub.calls.length, localStorage.length]).toEqual([1, 0]);
    clickBtn("Private routes"); seed(ACCOUNT_A, exampleTrack(), ID_A); clickBtn("Private routes");
    await screen.findByRole("button", { name: /Preview Run route/i });
    expect([stub.calls.filter((c) => c.method === "GET" && c.url === ENDPOINT).length, localStorage.length]).toEqual([2, 0]);
    store = {};
    clickBtn("Preview example route");
    await screen.findByRole("heading", { name: "Preview example route" });
    const preview = screen.getByRole("region", { name: "Import route preview" });
    expectTrace(preview, /Run route trace, .*, 16 min 8 s, Recorder, 2 segments/i,
      ["Run", "16 min 8 s", "Recorder", /Example routes are not saved to your account/i], ["0.003"]);
    goneRole("button", "Save", preview);
    clickIn(preview, "Close preview");
    expect([posts(), store[ACCOUNT_A]]).toEqual([[], undefined]);
    await uploadPreview(exampleTrack());
    expect(posts()).toEqual([]);
    clickBtn("Cancel");
    expect(posts()).toEqual([]);
    for (const count of [1, 2]) {
      await uploadPreview(exampleTrack());
      await saveSee("Run route saved.");
      expect([posts().length, screen.getAllByRole("listitem").length]).toEqual([count, 1]);
    }
    expect(store[ACCOUNT_A]).toHaveLength(1);
  });

  it("imports a HealthKit ride via preview before saving and rejects bad files locally", async () => {
    await openTracks();
    upload("{bad");
    await screen.findByText("That file is not valid JSON.");
    const big = jsonFile("{}", "big.json");
    Object.defineProperty(big, "size", { value: MAX_TRACK_BYTES + 1 });
    changeFiles("Import route JSON file", [big]);
    await screen.findByText("That file is larger than the 2 MiB limit.");
    expect(posts()).toEqual([]);
    const ride = makeRideTrack();
    await uploadPreview(ride, "ride.json");
    const preview = screen.getByRole("region", { name: "Import route preview" });
    expectTrace(preview, /Ride route trace, .*, 30 min, Apple Health, 2 segments/i,
      ["Ride", "Apple Health", "30 min"], ["12.345678", "-45.678912"]);
    expect(posts()).toEqual([]);
    clickIn(preview, "Save");
    await screen.findByText("Ride route saved.");
    expect(posts()).toHaveLength(1);
    expect(posts()[0].body).toEqual(ride);
  });

  describe("pace and splits", () => {
    /** Straight north: metres from the start, and seconds since it. */
    const runOf = (...segments: [number, number][][]): Track => {
      const at = (s: number) => new Date(Date.UTC(2026, 11, 14, 7) + s * 1000).toISOString();
      return { version: 1, source: "recorder", id: ID_A, sport: "run", start: at(0), end: at(3600), tz: "UTC",
        segments: segments.map((s) => s.map(([metres, seconds]) => ({ lat: metres / 111_194.9266, lon: 0, at: at(seconds) }))) };
    };
    const open = async (track: Track) => {
      seed(ACCOUNT_A, track, ID_B); await openTracks(/Recorder|Apple Health/); clickBtn(/^Preview (Run|Ride) route/);
      const saved = await screen.findByRole("region", { name: "Saved route preview" }); await within(saved).findByRole("img"); return within(saved);
    };
    const figure = (saved: ReturnType<typeof within>, label: string) => saved.queryByText(label, { selector: "dt" })?.nextElementSibling?.textContent;
    const rows = (saved: ReturnType<typeof within>) => within(saved.getByRole("table", { name: "Splits" })).getAllByRole("row").map((r) => [...r.children].map((c) => c.textContent));
    it("shows a saved run by the kilometre in a real table, with the last part named as one, and leaves the pause out", async () => {
      rememberTrainingPrefs(hA, { distanceUnit: "km" }); const saved = await open(runOf([[0, 0], [600, 180]], [[900, 1500], [2300, 1920]]));
      expect([figure(saved, "Average pace"), figure(saved, "Duration")]).toEqual(["5:00 per km", "1 h"]);
      expect(rows(saved)).toEqual([["Km", "Pace per km"], ["1", "5:00"], ["2", "5:00"]]); expect(saved.getByText("Pauses do not count in the pace.")).toBeTruthy();
      expect(saved.getAllByRole("columnheader")).toHaveLength(2); expect(saved.getAllByRole("rowheader")).toHaveLength(2);
    });
    it("goes by the unit of the person, and names no pace for a part that nobody runs like that", async () => {
      rememberTrainingPrefs(hA, { distanceUnit: "mi" }); const saved = await open(runOf([[0, 0], [1609.344, 480], [3218.688, 600], [4023.36, 840]]));
      expect(figure(saved, "Average pace")).toBe("5:36 per mile"); expect(rows(saved)).toEqual([["Mile", "Pace per mile"], ["1", "8:00"], ["2", "Unknown"], ["Last 0.5 mi, partial", "8:00"]]);
      expect(saved.queryByText(/^Pauses/)).toBeNull();
    });
    it("gives a ride its speed", async () => {
      rememberTrainingPrefs(hA, { distanceUnit: "km" }); const saved = await open({ ...runOf([[0, 0], [1000, 120], [2500, 360]]), sport: "ride" });
      expect(figure(saved, "Average speed")).toBe("25 km/h"); expect(rows(saved)).toEqual([["Km", "Speed, km/h"], ["1", "30"], ["2", "22.5"], ["Last 0.5 km, partial", "22.5"]]);
    });
    it.each<[string, Track, number]>([
      ["jumps to the other end of the world", runOf([[0, 0], [9_000_000, 600]]), 0], ["stands still", runOf([[0, 0], [0, 600]]), 0], ["is shorter than one kilometre", runOf([[0, 0], [800, 240]]), 1],
    ])("has no splits for a route that %s", async (_, track, paces) => {
      rememberTrainingPrefs(hA, { distanceUnit: "km" }); const saved = await open(track);
      expect(saved.queryAllByText("Average pace")).toHaveLength(paces); expect([saved.queryByRole("table"), saved.queryByRole("button", { name: "Splits" })]).toEqual([null, null]);
    });
    it("keeps the splits of a long ride closed until they are asked for", async () => {
      rememberTrainingPrefs(hA, { distanceUnit: "km" }); const saved = await open({ ...runOf([[0, 0], [30_000, 3600]]), sport: "ride" });
      const splits = saved.getByRole("button", { name: "Splits" }); expect(splits.getAttribute("aria-expanded")).toBe("false"); expect(saved.queryByRole("table")).toBeNull();
      fireEvent.click(splits); await waitFor(() => expect(rows(saved)).toHaveLength(31));
    });
  });

  it("selects a saved track for preview and drops stale responses on switch", async () => {
    seed(ACCOUNT_A, exampleTrack(), ID_A);
    seed(ACCOUNT_A, makeRideTrack(), ID_B);
    render(<PrivateTracks h={hA} />);
    clickBtn("Private routes");
    await screen.findByRole("button", { name: /Preview Run route/i });
    const releaseRun = holdSettled(stub, (c) => c.url.includes(ID_A), { eager: true });
    clickBtn(/Preview Run route/i);
    await screen.findByText("Loading route trace…");
    clickBtn(/Preview Ride route/i);
    const saved = await screen.findByRole("region", { name: "Saved route preview" });
    await within(saved).findByRole("img", { name: /Ride route trace, .*, 30 min, Apple Health, 2 segments/i });
    await releaseRun();
    expect(within(saved).getByRole("img", { name: /Ride route trace/i }).querySelectorAll("path")).toHaveLength(2);
    goneText(["Recorder"], saved);
    expect(saved.innerHTML).not.toContain("12.345678");
  });

  it("handles list/detail/save failures, retries, double-taps, and 409 conflicts", async () => {
    stub.intercept = lost;
    await openTracks("Private routes couldn't be read");
    stub.intercept = null;
    seed(ACCOUNT_A, makeRideTrack(), ID_B);
    clickBtn("Try again");
    await screen.findByRole("button", { name: /Preview Ride route/i });

    stub.intercept = () => jsonRes({}, 503);
    clickBtn(/Preview Ride route/i);
    await screen.findByText("This route couldn't be loaded");
    stub.intercept = null;
    clickBtn("Try again");
    await screen.findByRole("img", { name: /Ride route trace/i });

    await uploadPreview(exampleTrack());
    stub.intercept = lost;
    await saveSee("We couldn't confirm that this route was saved");
    stub.intercept = null;
    const releasePost = holdSettled(stub, (c) => c.method === "POST", { eager: true });
    const saveBtn = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    await releasePost();
    await screen.findByText("Run route saved.");
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toEqual(posts()[0].body);

    const wrongSource = { ...exampleTrack(), source: "healthkit" as const };
    await uploadPreview(wrongSource);
    stub.intercept = () => jsonRes({ error: "healthkit_source_missing" }, 409);
    await saveSee("Apple Health source needed");
    stub.intercept = null;
    await saveSee("This route conflicts with your connected source");
    expect(store[ACCOUNT_A].find((r) => r.track.id === wrongSource.id)?.track.source).toBe("recorder");

    clickBtn("Cancel");
    await uploadPreview({ ...exampleTrack(), sport: "ride" as const });
    await saveSee("Your account already holds a different route for this activity");
    stub.intercept = () => jsonRes({ error: "account_mismatch" }, 409);
    await saveSee("We couldn't confirm that this route was saved");
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);

    stub.intercept = null;
    setOnline(false);
    const postsBefore = posts().length;
    await saveSee("Saving a route needs a connection");
    expect(posts()).toHaveLength(postsBefore);
  });

  describe("keyboard focus", () => {
    // The focus follows in an effect, which can run just after the new text is there.
    const focused = (el: () => Element | null) => waitFor(() => expect(document.activeElement).toBe(el())); const button = (name: string | RegExp) => screen.findByRole("button", { name });
    const press = async (name: string | RegExp) => { const pressed = await button(name); pressed.focus(); fireEvent.click(pressed); };
    const routes = () => screen.getByRole("group", { name: "Your routes" });
    it("goes back to the route's own button after its preview, and stays in place on every Try again", async () => {
      seed(ACCOUNT_A, makeRideTrack(), ID_B); stub.intercept = lost; await openTracks("Private routes couldn't be read");
      stub.intercept = null; await press("Try again"); await focused(() => routes());
      const row = await button(/Preview Ride route/i); await focused(() => routes());
      stub.intercept = () => jsonRes({}, 503); await press(/Preview Ride route/i); await screen.findByText("This route couldn't be loaded");
      stub.intercept = null; await press("Try again"); await focused(() => screen.getByRole("heading", { name: "Saved route preview" }));
      await screen.findByRole("img", { name: /Ride route trace/i }); await press("Close preview"); await focused(() => row);
      stub.intercept = () => jsonRes({ error: "not_found" }, 404); await press(/Preview Ride route/i);
      stub.intercept = null; await press("Refresh list"); await focused(() => routes()); await button(/Preview Ride route/i);
    });
    it("goes on from an import that is refused, not saved, or closed while the list is read again", async () => {
      await openTracks(); upload("{}"); await screen.findByText("That file couldn't be previewed");
      await press("Dismiss"); await button("Import route JSON"); await focused(() => screen.getByRole("button", { name: "Import route JSON" }));
      await uploadPreview(exampleTrack()); await focused(() => screen.getByRole("heading", { name: "Preview route" }));
      const release = holdSettled(stub, (c) => c.method === "POST", { answer: () => jsonRes({}, 503) }); await press("Save");
      const save = await button("Save"); expect(save).toHaveProperty("disabled", true); dropFocus();
      await release(); await screen.findByText("We couldn't confirm that this route was saved"); await focused(() => save);
      await press("Cancel"); await focused(() => routes()); await button("Import route JSON"); await focused(() => routes());
      await press("Preview example route"); await press("Close preview"); await button("Import route JSON"); await focused(() => screen.getByRole("button", { name: "Import route JSON" }));
    });
  });

  it("leaks nothing across account switches, including delayed responses and open previews", async () => {
    seed(ACCOUNT_A, exampleTrack(), ID_A);
    seed(ACCOUNT_B, makeRideTrack(), ID_C);
    const { rerender } = render(<PrivateTracks h={hA} />);
    const releaseA = holdSettled(stub, (c) => c.account === ACCOUNT_A, { eager: true });
    clickBtn("Private routes");
    await screen.findByText("Reading your private routes…");
    const hB = await switchAccountTo(ACCOUNT_B);
    rerender(<PrivateTracks h={hB} />);
    await releaseA();
    goneText([/Recorder/, /Run ·/]);
    clickBtn("Private routes");
    await screen.findByRole("button", { name: /Preview Ride route/i });
    goneText([/Recorder/]);
    expect(stub.calls.map((c) => c.account)).toEqual([ACCOUNT_A, ACCOUNT_B]);
    clickBtn("Preview example route");
    await screen.findByRole("heading", { name: "Preview example route" });
    await act(async () => { unbindAccount(); });
    await waitFor(() => goneRole("heading", "Preview example route"));
    goneRole("button", "Private routes");
  });
});
