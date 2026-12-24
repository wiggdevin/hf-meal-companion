// @vitest-environment jsdom
/** NutritionReview tests: no-store loading, gap simulations, decisions, stale & account guards, retries. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NutritionReview from "@/components/training/NutritionReview";
import { COMMIT_FEEDBACK_MS } from "@/components/ui/ActionFeedback";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import type { NutritionReviewData } from "@/lib/training/nutrition-review";
import type { TargetRevision } from "@/lib/types";
import { ACCOUNT_A, ACCOUNT_B, deferred, type FetchCall, ID_A, ID_B, ID_C, jsonRes, recordFetch } from "./_body_fixtures";
import {
  clickBtn, flushMicrotasks, goneRole, goneText, seesAll, setOnline,
  setupDomTest, switchAccountTo, teardownDomTest, withSyncedEvent,
} from "./_body_harness";

const REVIEW_URL = "/api/nutrition/review";
const DECIDE_URL = `/api/proposals/${ID_A}/decide`;
const APPROVED_REV: TargetRevision = {
  id: ID_C, revision: 4, source: "derived", effectiveFrom: "2020-01-01",
  training: { kcal: 2550, protein: 150, carbs: 319, fat: 75 }, rest: { kcal: 2200, protein: 150, carbs: 231, fat: 75 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: {
    effectiveDate: "2020-01-01", weightKg: 72, weightSource: "weigh-in", trainingWeekdays: [1, 3, 5],
    activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1",
  },
};
const readyTarget = () => jsonRes({
  status: "ready",
  target: {
    id: ID_C, mode: "grams", raisedToFloor: false,
    resolved: { training: APPROVED_REV.training, rest: APPROVED_REV.rest }, revision: APPROVED_REV,
  },
});
const est = (
  status: "estimating" | "burn_in", kcal: number | null, low: number | null, high: number | null,
  qualifiedDays: number, weighInCount: number, missingIntake: number, reason: string, dataWeight: number,
) => ({ status, kcal, low, high, qualifiedDays, weighInCount, missingIntake, reason, dataWeight });
const PROPOSAL = {
  id: ID_A, weekStart: "2027-03-09", createdAt: "2027-03-15T06:00:00.000Z", status: "pending" as const, basedOnEstimateId: ID_B,
  proposed: { kcalTrain: 2550, kcalRest: 2200, proteinG: 150, fatG: 75, carbG: 319, deltaKcalTrain: 100, deltaKcalRest: 100,
    raisedToFloor: false },
};
const makeReview = (over: Partial<NutritionReviewData> = {}): NutritionReviewData => ({
  date: "2027-03-15", target: { rev: 3, training: 2450, rest: 2100 },
  current: est("estimating", 2520, 2380, 2660, 22, 18, 6, "Weighted from 22 counted days and 18 weigh-ins", 0.75),
  partial: est("estimating", 2490, 2320, 2650, 14, 18, 14, "Based on 14 counted days", 0.45),
  stale: est("burn_in", null, null, null, 0, 0, 28, "Needs more counted days and weigh-ins", 0),
  proposal: PROPOSAL, ...over,
});

let hA: AccountHandle;
let calls: FetchCall[];
const stubFetch = (handler: (call: FetchCall) => Response | Promise<Response>) => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = recordFetch(input, init);
    calls.push(call);
    return handler(call);
  }));
};
const routeReviews = (
  onReview: (n: number) => Response | Promise<Response>,
  onDecide: () => Response,
  onTarget: () => Response | Promise<Response>,
) => {
  let reads = 0;
  stubFetch((call) => {
    if (call.url === REVIEW_URL) return onReview(++reads);
    if (call.url === DECIDE_URL) return onDecide();
    if (call.url.startsWith("/api/targets?date=")) return onTarget();
    throw new Error(`Unexpected fetch: ${call.url}`);
  });
  return () => reads;
};
const openToggle = () => screen.getByRole("button", { name: /Nutrition review/i });
const mountOpen = () => { const view = render(<NutritionReview h={hA} />); fireEvent.click(openToggle()); return view; };
const noDecisions = () => { goneRole("button", "Use these"); goneRole("button", "Keep mine"); };
async function openAndDecide(decisionLabel: string) {
  const view = mountOpen();
  await flushMicrotasks();
  seesAll(["Rev 3"]);
  clickBtn(decisionLabel);
  await flushMicrotasks(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(COMMIT_FEEDBACK_MS); });
  return view;
}

beforeEach(() => { hA = setupDomTest(ACCOUNT_A); calls = []; });
afterEach(teardownDomTest);

/** A browser takes the focus off a button once it is disabled. jsdom leaves it there, and ignores blur() on it. */
const dropFocus = () => { const gone = document.body.appendChild(document.createElement("button")); act(() => { gone.focus(); gone.remove(); }); };

describe("NutritionReview", () => {
  it("fetches on demand with no-store, renders explanations, and switches to read-only simulations", async () => {
    stubFetch(() => jsonRes(makeReview()));
    render(<NutritionReview h={hA} />);
    expect(calls).toHaveLength(0);
    const toggle = openToggle();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    await screen.findByText("Active target");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: REVIEW_URL, method: "GET", cache: "no-store", account: ACCOUNT_A });
    seesAll([
      "Rev 3", "2,450", "2,100", "Current estimate", "2,520", "22 / 28", "18 / 28", "6 / 28",
      "Weighted from 22 counted days and 18 weigh-ins.",
      /Only approving a proposal changes your targets here/i,
      /Estimated range 2,380–2,660 kcal\/day/i,
      /75% from logs · 25% from profile/i,
      /Missing intake days are treated as unknown, never as 0 kcal/i,
    ]);
    expect(screen.getByRole("button", { name: "Use these" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();

    clickBtn("14d food gap");
    expect(screen.getAllByText("Read-only simulation").length).toBeGreaterThanOrEqual(1);
    seesAll([/last 14 days of food logs/i, "Estimating", "2,490"]);
    goneText(["Current estimate"]);
    expect(screen.getAllByText("14 / 28")).toHaveLength(2);
    noDecisions();

    clickBtn("28d stale");
    seesAll([/last 28 days of food logs and weigh-ins/i, "No learned TDEE yet", "28 / 28"]);
    goneText([/from profile/i]);
    noDecisions();

    clickBtn("Current");
    expect(screen.getByRole("button", { name: "Use these" })).toBeTruthy();
    fireEvent.click(toggle); fireEvent.click(toggle);
    await waitFor(() => expect(calls).toHaveLength(2));
  });
  it("explains missing profile and zero 28-day logs without sign-in links", async () => {
    const empty: NutritionReviewData = {
      date: "2027-03-15", target: null, current: null, partial: null, stale: null, proposal: null,
    };
    const zero = est("burn_in", null, null, null, 0, 0, 28, "Waiting for logged days and weigh-ins", 0);
    for (const [data, heading, body] of [
      [empty, "No active target revision", ["Missing profile — no TDEE estimate yet", /Complete your profile/i]],
      [makeReview({ current: zero, proposal: null }), "No 28-day logs yet", ["No learned TDEE yet", /Log meals and weigh-ins/i]],
    ] as [NutritionReviewData, string, (string | RegExp)[]][]) {
      stubFetch(() => jsonRes(data));
      const { unmount } = mountOpen();
      await screen.findByText(heading);
      seesAll(body); goneRole("link", "/sign-in"); goneRole("button", "Use these");
      unmount();
    }
  });
  it("invalidates preview on approval, refreshes target cache + SYNCED_EVENT, and re-reads review", async () => {
    vi.useFakeTimers();
    const second = deferred<Response>();
    const reads = routeReviews(
      (n) => (n === 1 ? jsonRes(makeReview()) : second.promise),
      () => jsonRes({ status: "approved", targetProfileId: ID_C }),
      readyTarget,
    );
    const { synced } = await withSyncedEvent(async () => {
      await openAndDecide("Use these");
      expect(calls.find((c) => c.url === DECIDE_URL)).toMatchObject({
        method: "POST", account: ACCOUNT_A, body: { decision: "approve", expectedStatus: "pending" },
      });
      goneText(["Rev 3"]); goneRole("button", "Use these"); seesAll(["Reading nutrition review…"]);
      expect(calls.some((c) => c.url.startsWith("/api/targets?date=") && c.account === ACCOUNT_A)).toBe(true);
      const s = loadStore().settings;
      expect([s.activeTargetProfile?.revision, s.activeTargetProfile?.training.kcal]).toEqual([4, 2550]);
      expect(s.targetHistory?.map((r) => r.id)).toContain(ID_C);
      await act(async () => {
        second.resolve(jsonRes(makeReview({ target: { rev: 4, training: 2550, rest: 2200 }, proposal: null })));
        await Promise.resolve();
      });
      seesAll(["Rev 4", "2,550"]); goneRole("button", "Use these");
      expect(reads()).toBe(2);
    });
    expect(synced).toHaveBeenCalledTimes(1);
  });
  it("refreshes the authoritative revision after a concurrent approval in another tab", async () => {
    vi.useFakeTimers();
    const reads = routeReviews(
      (n) => jsonRes(makeReview({ proposal: n === 1 ? PROPOSAL : null })),
      () => jsonRes({ error: "conflict", message: "Proposal already decided." }, 409),
      readyTarget,
    );
    const { synced } = await withSyncedEvent(async () => { await openAndDecide("Keep mine"); });
    seesAll(["Review refreshed."]);
    expect([loadStore().settings.activeTargetProfile?.revision, reads()]).toEqual([4, 2]);
    expect(synced).toHaveBeenCalledTimes(1);
    goneRole("button", "Use these");
  });

  it("drops preview on account switch and blocks stale target cache writes", async () => {
    vi.useFakeTimers();
    const targetRead = deferred<Response>();
    const reads = routeReviews(
      () => jsonRes(makeReview()),
      () => jsonRes({ status: "approved", targetProfileId: ID_C }),
      () => targetRead.promise,
    );
    const { synced } = await withSyncedEvent(async () => {
      const { rerender } = await openAndDecide("Use these");
      const hB = await switchAccountTo(ACCOUNT_B);
      goneText(["Rev 3"]);
      goneRole("button", /Nutrition review/i);
      await act(async () => { targetRead.resolve(readyTarget()); await Promise.resolve(); });
      expect(loadStore().settings.activeTargetProfile).toBeUndefined();
      rerender(<NutritionReview h={hB} />);
      expect(openToggle().getAttribute("aria-expanded")).toBe("false");
      expect(reads()).toBe(2);
    });
    expect(synced).not.toHaveBeenCalled();
  });

  it("drops an in-flight review response from Account A after switching to Account B", async () => {
    const slowA = deferred<Response>();
    stubFetch(() => slowA.promise);
    const { rerender } = mountOpen();
    await screen.findByText("Reading nutrition review…");
    rerender(<NutritionReview h={await switchAccountTo(ACCOUNT_B)} />);
    await act(async () => { slowA.resolve(jsonRes(makeReview())); await Promise.resolve(); });
    goneText(["Active target", "Rev 3"]);
    expect([calls.length, calls[0].account]).toEqual([1, ACCOUNT_A]);
  });

  it("ignores stale out-of-order responses when a newer refresh finishes first", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const rev = (n: number, training: number, rest: number) =>
      jsonRes(makeReview({ target: { rev: n, training, rest }, proposal: null }));
    let n = 0;
    stubFetch(() => (++n === 1 ? rev(1, 2100, 1800) : n === 2 ? first.promise : second.promise));
    mountOpen();
    await screen.findByText("Rev 1");
    clickBtn("Refresh");
    const toggle = openToggle();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await act(async () => { second.resolve(rev(5, 2600, 2250)); await Promise.resolve(); });
    await screen.findByText("Rev 5");
    await act(async () => { first.resolve(rev(2, 2200, 1900)); await Promise.resolve(); });
    seesAll(["Rev 5"]);
    goneText(["Rev 2"]);
  });

  it("keeps the keyboard on the review while it is read again, and leaves someone who moved on alone", async () => {
    const replies = [() => jsonRes({ error: "server_error" }, 500), ...Array.from({ length: 4 }, () => () => jsonRes(makeReview()))];
    let read = 0; stubFetch((call) => (call.url === REVIEW_URL ? replies[read++]() : call.url === DECIDE_URL ? jsonRes({ status: "rejected" }) : readyTarget()));
    mountOpen(); const review = () => screen.getByRole("group", { name: "Your review" });
    const press = async (name: string) => { const button = await screen.findByRole("button", { name }); button.focus(); fireEvent.click(button);
      if (button.matches(":disabled")) dropFocus(); };
    for (const name of ["Try again", "Refresh"]) { await press(name); expect(document.activeElement).toBe(review()); await screen.findByText("Rev 3"); expect(document.activeElement).toBe(review()); }
    await press("Keep mine"); await waitFor(() => expect(document.activeElement).toBe(review()), { timeout: 3000 }); expect(read).toBe(4);
    await press("Keep mine"); const title = screen.getByRole("button", { name: "Nutrition review" }); title.focus();
    await waitFor(() => expect(read).toBe(5), { timeout: 3000 }); expect(document.activeElement).toBe(title);
  });
  it("handles server errors, schema validation failures, and offline state with retry recovery", async () => {
    const replies = [
      () => jsonRes({ error: "server_error" }, 500),
      () => jsonRes({ date: "bad-date", target: { rev: -1 } }),
      () => jsonRes(makeReview({ proposal: null })),
    ];
    let attempt = 0;
    stubFetch(() => replies[attempt++]());
    mountOpen();
    await screen.findByText("Couldn't read nutrition review");
    clickBtn("Try again");
    await screen.findByText("Couldn't read nutrition review");
    expect(attempt).toBe(2);
    setOnline(false);
    clickBtn("Try again");
    await screen.findByText("Nutrition review needs a connection");
    expect(attempt).toBe(2);
    setOnline(true);
    clickBtn("Try again");
    await screen.findByText("Active target");
    seesAll(["Rev 3"]);
    expect(attempt).toBe(3);
  });

  it("accepts non-positive estimate.low (-10 and 0) and omits invalid range text", async () => {
    const base = makeReview({ proposal: null });
    stubFetch(() => jsonRes(makeReview({
      proposal: null,
      current: { ...base.current!, low: -10, high: 3700 },
      partial: { ...base.partial!, low: 0, high: 3200 },
    })));
    mountOpen();
    await screen.findByText("Active target");
    goneText(["Couldn't read nutrition review", /Estimated range/i]);
    seesAll(["2,520"]);
    clickBtn("14d food gap");
    seesAll(["2,490"]);
    goneText([/Estimated range/i]);
  });
});
