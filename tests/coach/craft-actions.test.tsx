// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import { deliverDockText } from "@/components/coach/use-dock-submit";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { generateProgram, readProgram, saveProgram } from "@/lib/training/strength-program";
import { exampleTrack, trackSummary } from "@/lib/training/track";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coach-client", async original => ({
  ...await original<typeof import("@/lib/coach-client")>(), postTurn: post,
}));
vi.mock("@/lib/coach/undo-client", async original => ({
  ...await original<typeof import("@/lib/coach/undo-client")>(), listCoachUndos: async () => [],
}));

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const cardId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const preview = { owner: "craft_owner", viewer: "craft_viewer", kind: "lift", exercises: ["Row"],
  segments: [], distanceM: null };
const card = { ...preview, id: cardId, mine: true, copied: false, kudos: false };
const estimate = { status: "estimating", kcal: 2400, low: null, high: null, qualifiedDays: 28,
  weighInCount: 28, missingIntake: 0, reason: null, dataWeight: 1 };
const session = (id: string, kind = "lift") => ({ id, kind, title: "Midnight", tz: "America/Los_Angeles",
  startedAt: "2026-12-13T05:00:00.000Z", status: "finished", distanceM: null,
  sets: [{ exercise: "Row", done: id === second }], notes: "private text" });
let h: AccountHandle;
let recent: ReturnType<typeof session>[];
let revoked: boolean;
let loseReply: boolean;
const calls: { url: string; body?: string; user: string | null; cache?: string }[] = [];
const writes = () => calls.filter(c => c.body).map(c => JSON.parse(c.body!));
function shell() {
  render(<CoachShell userId={owner} threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
}
async function ask(text: string) {
  await act(async () => { expect(deliverDockText(text)).toBe(true); });
}
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  localStorage.clear();
  h = bindAccount(owner);
  calls.length = 0;
  revoked = false;
  loseReply = false;
  recent = [session(first), session(second)];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body as string | undefined;
    calls.push({ url, body, user: new Headers(init?.headers).get("x-smc-account"), cache: init?.cache });
    if (url === "/api/training/sessions") return Response.json({ recent });
    if (url === "/api/prototype/day?date=2026-12-12") return Response.json({
      date: "2026-12-12", accountId: owner, training: { sessions: recent },
    });
    if (url === "/api/prototype/tracks") return Response.json({ tracks: [trackSummary(exampleTrack(), second)] });
    if (url === "/api/prototype/shares?id=" + cardId) return revoked
      ? Response.json({}, { status: 404 }) : Response.json({ card });
    if (url === "/api/prototype/shares") {
      if (!body) return Response.json({ cards: [card], handle: "craft_owner", choices: [] });
      const { action, draft } = JSON.parse(body);
      if (action === "preview") return Response.json({ preview: draft.kind === "track"
        ? { ...preview, kind: "run", distanceM: 3000, exercises: [] } : preview, revision: "a".repeat(64) });
      if (loseReply) return new Response(null, { status: 500 });
      return Response.json({ card });
    }
    if (url === "/api/prototype/nutrition") return Response.json({
      date: "2026-12-13", target: { rev: 1, training: 2200, rest: 1900 },
      current: estimate, stale: estimate, partial: estimate,
      proposal: { id: first, weekStart: "2026-12-07", createdAt: "2026-12-13T00:00:00Z",
        basedOnEstimateId: second, status: "pending", proposed: { kcalTrain: 2300, kcalRest: 2000, proteinG: 100,
          carbG: 250, fatG: 70, deltaKcalTrain: 100, deltaKcalRest: 100, raisedToFloor: false } },
    });
    if (url.endsWith("/decide")) return Response.json({ status: "approved", targetProfileId: second });
    return new Response(null, { status: 404 });
  }));
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  post.mockReset();
});

describe("Craft requests in the actual coach dock", () => {
  it("offers working examples without posting unrecognized requests to a provider", async () => {
    shell();
    await click("Show my lifts");
    await screen.findByText("Which one did you mean?");
    await ask("don't share that lift with @craft_viewer");
    expect(await screen.findByText(/Try “show that lift”/)).toBeTruthy();
    expect(writes()).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the same share preview while a confirmation is pending and after a disconnect", async () => {
    recent = [session(first)];
    shell();
    await ask("share that lift with @craft_viewer");
    await screen.findByText("Row");
    let release!: (value: Response) => void;
    const pending = new Promise<Response>(done => { release = done; });
    vi.mocked(fetch).mockReturnValueOnce(pending);
    await click("Confirm share");
    expect(screen.getByRole("button", { name: "Clear selection" })).toHaveProperty("disabled", true);
    act(() => { expect(deliverDockText("that run")).toBe(false); });
    await act(async () => { window.dispatchEvent(new Event("offline")); release(new Response(null, { status: 500 })); });
    expect(await screen.findByText(/Share unconfirmed/)).toBeTruthy();
    act(() => { window.dispatchEvent(new Event("online")); });
    await click("Retry share");
    await screen.findByText(/Shared with @craft_viewer/);
    expect(writes().map(w => w.action)).toEqual(["preview", "share"]);
  });

  it("asks between duplicate titles, reads the chosen local day, previews and shares only that ID", async () => {
    shell();
    await ask("show that lift");
    expect(await screen.findByText("Which one did you mean?")).toBeTruthy();
    expect(writes()).toEqual([]);
    await click(/bbbbbb$/);
    expect(await screen.findByText(/1 completed set/)).toBeTruthy();
    expect(screen.queryByText(/private text/)).toBeNull();
    recent.reverse();
    await ask("share that lift with @craft_viewer");
    await screen.findByText("Row");
    expect(writes()).toEqual([{ action: "preview", draft: { kind: "lift", viewer: "craft_viewer", id: second } }]);
    await click("Decline");
    expect(writes()).toHaveLength(1);
    await ask("share that lift with @craft_viewer");
    loseReply = true;
    await click("Confirm share");
    loseReply = false;
    await click("Retry share");
    expect(await screen.findByText(/Shared with @craft_viewer/)).toBeTruthy();
    expect(writes()[2]).toMatchObject({ action: "share", draft: { id: second } });
    expect(writes()[3]).toEqual(writes()[2]);
    expect(calls.every(c => c.user === owner && c.cache === "no-store")).toBe(true);
    expect(post).not.toHaveBeenCalled();
    recent = [session(first)];
    await ask("that lift");
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
    await ask("show my lifts");
    expect(await screen.findByText(/0 completed sets/)).toBeTruthy();
  });

  it("resolves run sessions and private route summaries separately without fetching GPS", async () => {
    recent = [session(first, "run")];
    shell();
    await ask("that run");
    await click(/aaaaaa$/);
    await screen.findByText("Distance wasn’t recorded.");
    await ask("share that run with @craft_viewer");
    await screen.findByText(/Only runs with a saved route/);
    expect(writes()).toEqual([]);
    await ask("show my runs");
    await click(/bbbbbb$/);
    await screen.findByText(/Private route/);
    await ask("share that run with @craft_viewer");
    await screen.findByRole("button", { name: "Confirm share" });
    expect(writes()).toEqual([{ action: "preview", draft: { kind: "track", id: second, viewer: "craft_viewer" } }]);
    expect(calls.find(c => c.url.includes("tracks?"))).toBeUndefined();
  });

  it("clears revoked content even if the list still has the old card", async () => {
    shell();
    await ask("show that shared card");
    await screen.findByText("Row");
    revoked = true;
    await click("Check again");
    await screen.findByText(/no longer available/);
    expect(screen.queryByText("Row")).toBeNull();
    expect(calls.filter(c => c.url.endsWith(cardId))).toHaveLength(2);
  });

  it("drops an open confirmation on account switch", async () => {
    recent = [session(first)];
    shell();
    await ask("share that lift with @craft_viewer");
    const confirm = await screen.findByRole("button", { name: "Confirm share" });
    act(() => { bindAccount(other); });
    expect(screen.queryByText("Row")).toBeNull();
    fireEvent.click(confirm);
    expect(writes().map(w => w.action)).toEqual(["preview"]);
  });

  it("requires approval for program changes and leaves an intervening edit alone", async () => {
    const original = generateProgram(3, "bodyweight");
    saveProgram(h, original);
    shell();
    const request = "make a two day dumbbell program";
    await ask(request);
    await click("Decline");
    expect(readProgram(h)).toEqual(original);
    await ask(request);
    const changed = generateProgram(4, "bodyweight");
    saveProgram(h, changed);
    await click("Save program");
    expect(readProgram(h)).toEqual(changed);
    await ask(request);
    await click("Save program");
    expect(readProgram(h)).toEqual(generateProgram(2, "dumbbells"));
    expect(writes()).toEqual([]);
  });

  it("opens the real nutrition review and posts only on explicit approval", async () => {
    shell();
    await ask("review my targets");
    await screen.findByRole("button", { name: "Use these" });
    expect(writes()).toEqual([]);
    await click("Use these");
    expect(writes()).toEqual([{ decision: "approve", expectedStatus: "pending" }]);
    expect(calls.at(-1)?.url).toBe("/api/proposals/" + first + "/decide");
  });

  it.each([["NODE_ENV", "production"], ["NEXT_PUBLIC_CRAFT_DEMO", ""],
    ["NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid"]])("keeps local requests out when %s differs", async (key, value) => {
    vi.stubEnv(key, value);
    post.mockRejectedValue(new Error("offline"));
    shell();
    await ask("that lift");
    expect(screen.queryByText("Local coach")).toBeNull();
    expect(post).toHaveBeenCalledOnce();
  });
});
