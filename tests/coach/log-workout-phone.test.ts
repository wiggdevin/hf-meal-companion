// @vitest-environment jsdom
/** The coach logs a workout: what the phone sends, a second try, and Undo. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction, UNDONE_REASON } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { workoutCreateSchema } from "@/lib/health/workouts";
import { resetTestAccount } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));
const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], NOW = new Date("2027-03-08T14:00:00Z"), PATH = "/api/health/workouts";
type Row = { id: string; rev: number; requestId: string; removed?: boolean };
let rows: Row[], sent: { method: string; url: string; body: Record<string, unknown> | null }[], lose = false;
/** As the server does it: a request id that is there already answers with the row that it made. */
const online = () => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : null; if (!String(url).startsWith(PATH)) return Response.json({ undos: [], next: null });
  sent.push({ method, url: String(url), body });
  if (method === "DELETE") {
    const at = new URL(String(url), "http://x"), row = rows.find((r) => r.id === at.pathname.split("/").at(-1) && !r.removed); if (!row) return Response.json({ error: "not_found" }, { status: 404 });
    if (at.searchParams.get("rev") !== String(row.rev)) return Response.json({ error: "stale" }, { status: 409 }); row.removed = true; return new Response(null, { status: 204 });
  }
  let row = rows.find((r) => r.requestId === body.requestId); if (!row) rows.push(row = { id: `w${rows.length + 1}`, rev: 1, requestId: body.requestId });
  if (lose) throw new TypeError("connection lost"); return Response.json({ workout: { ...body, ...row } });
}));
const action = (over: object = {}): CoachAction => ({ actionId: crypto.randomUUID(), kind: "log_workout", modality: "endurance", title: "Run", start: "2027-03-08T13:30:00.000Z", end: "2027-03-08T14:00:00.000Z", tz: "America/New_York", distanceM: 5000, unit: "km", effort: 6, burned: 310, flagged: [], ...over });
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: NOW });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token : null, { owner: A });
const told = vi.fn();
beforeEach(async () => { localStorage.clear(); resetApplyState(); await resetTestAccount(A); bindAccount(A); [rows, sent, lose] = [[], [], false]; online(); told.mockReset(); window.addEventListener(BODY_CHANGED_EVENT, told); });
afterEach(() => { window.removeEventListener(BODY_CHANGED_EVENT, told); vi.unstubAllGlobals(); });

describe("on the phone", () => {
  it("saves it once with all that they said, tells the page, and takes it back once", async () => {
    const a = action(), done = await run(a); expect(done).toEqual({ status: "applied", token: { kind: "log_workout", id: "w1", rev: 1 } }); expect(told).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ method: "POST", url: PATH, body: { requestId: `coach:${a.actionId}`, modality: "endurance", title: "Run", start: "2027-03-08T13:30:00.000Z", end: "2027-03-08T14:00:00.000Z", tz: "America/New_York", distanceM: 5000, rpe: 6, activeKcal: 310 } }]); expect(workoutCreateSchema.safeParse(sent[0].body).success).toBe(true);
    expect(await run(a), "the same card again").toMatchObject({ status: "applied" }); expect(rows).toHaveLength(1);
    await takeBack(a, done); expect(rows).toEqual([expect.objectContaining({ removed: true })]); expect(sent.at(-1)).toMatchObject({ method: "DELETE", url: `${PATH}/w1?rev=1` }); expect(told).toHaveBeenCalledTimes(2); expect(await run(a)).toEqual({ status: "failed", reason: UNDONE_REASON });
  });
  it("sends no figure that nobody said", async () => {
    await run(action({ title: undefined, distanceM: undefined, unit: undefined, effort: undefined, burned: undefined })); expect(sent[0].body).toMatchObject({ title: null, distanceM: null, rpe: null, activeKcal: null }); expect(workoutCreateSchema.safeParse(sent[0].body).success).toBe(true);
  });
  it("saves it once after a lost answer", async () => {
    lose = true; const a = action(); expect(await run(a)).toMatchObject({ status: "failed", reason: expect.stringContaining("one card never saves twice") }); expect(told).not.toHaveBeenCalled();
    lose = false; expect(await run(a)).toMatchObject({ status: "applied", token: { id: "w1" } }); expect(rows).toHaveLength(1);
    const gone = action(); rows.push({ id: "w9", rev: 2, requestId: `coach:${gone.actionId}`, removed: true }); expect(await run(gone), "removed on Body since").toMatchObject({ status: "failed", reason: expect.stringContaining("removed since") });
  });
  it("says so when there is no connection", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))); expect(await run(action())).toMatchObject({ status: "failed" }); expect(rows).toEqual([]);
  });
  it("says so when the server refuses it, and when it is only busy", async () => {
    for (const [status, said] of [[422, "did not save"], [400, "did not save"], [500, "could not be reached"], [429, "could not be reached"], [408, "could not be reached"]] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "x" }, { status }))); expect(await run(action()), `${status}`).toMatchObject({ status: "failed", reason: expect.stringContaining(said) });
    }
  });
  it("leaves a workout alone that was changed or removed since", async () => {
    const a = action(), done = await run(a); rows[0].rev = 2; await expect(takeBack(a, done)).rejects.toThrow("You changed this workout since"); expect(rows[0].removed).toBeUndefined();
    rows[0].removed = true; told.mockReset(); expect(await takeBack(a, done)).toEqual({ already: true }); expect(told, "the page reads again").toHaveBeenCalledOnce();
    const b = action(), kept = await run(b); vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).startsWith(PATH) ? Response.json({}, { status: 500 }) : Response.json({ undos: [], next: null }))); await expect(takeBack(b, kept)).rejects.toThrow("Undo did not save");
    online(); await takeBack(b, kept); expect(rows[1].removed).toBe(true);
  });
  it("leaves a workout alone that was changed between a lost answer and the second try", async () => {
    lose = true; const a = action(); await run(a); lose = false; rows[0].rev = 2;
    const done = await run(a); expect(done).toMatchObject({ status: "applied", token: { id: "w1", rev: 1 } });
    await expect(takeBack(a, done)).rejects.toThrow("You changed this workout since"); expect(rows[0].removed).toBeUndefined();
  });
  it("logs nothing for another account", async () => {
    const a = action(); unbindAccount(); bindAccount(B); expect(await run(a)).toEqual({ status: "failed", reason: OTHER_ACCOUNT_REASON }); expect(sent).toEqual([]);
  });
});
