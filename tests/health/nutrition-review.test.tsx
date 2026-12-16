// @vitest-environment jsdom
/**
 * Unit tests for NutritionReview using fixed synthetic HTTP responses only.
 * Verifies on-demand no-store loading, schema validation, read-only gap simulations,
 * missing-profile / empty states, proposal approval & rejection cache/re-read flows,
 * stale response & stale account-handle guards, and error retry handling.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NutritionReview from "@/components/training/NutritionReview";
import { COMMIT_FEEDBACK_MS } from "@/components/ui/ActionFeedback";
import {
  ACCOUNT_HEADER,
  bindAccount,
  unbindAccount,
  type AccountHandle,
} from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { NutritionReviewData } from "@/lib/training/nutrition-review";
import type { TargetRevision } from "@/lib/types";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ESTIMATE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REVISION_4_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REVIEW_URL = "/api/nutrition/review";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeReview(over: Partial<NutritionReviewData> = {}): NutritionReviewData {
  return {
    date: "2027-03-15",
    target: { rev: 3, training: 2450, rest: 2100 },
    current: {
      status: "estimating",
      kcal: 2520,
      low: 2380,
      high: 2660,
      qualifiedDays: 22,
      weighInCount: 18,
      missingIntake: 6,
      reason: "Weighted from 22 counted days and 18 weigh-ins",
      dataWeight: 0.75,
    },
    partial: {
      status: "estimating",
      kcal: 2490,
      low: 2320,
      high: 2650,
      qualifiedDays: 14,
      weighInCount: 18,
      missingIntake: 14,
      reason: "Based on 14 counted days",
      dataWeight: 0.45,
    },
    stale: {
      status: "burn_in",
      kcal: null,
      low: null,
      high: null,
      qualifiedDays: 0,
      weighInCount: 0,
      missingIntake: 28,
      reason: "Needs more counted days and weigh-ins",
      dataWeight: 0,
    },
    proposal: {
      id: PROPOSAL_ID,
      weekStart: "2027-03-09",
      createdAt: "2027-03-15T06:00:00.000Z",
      status: "pending",
      basedOnEstimateId: ESTIMATE_ID,
      proposed: {
        kcalTrain: 2550,
        kcalRest: 2200,
        proteinG: 150,
        fatG: 75,
        carbG: 319,
        deltaKcalTrain: 100,
        deltaKcalRest: 100,
        raisedToFloor: false,
      },
    },
    ...over,
  };
}

const APPROVED_REVISION: TargetRevision = {
  id: REVISION_4_ID,
  revision: 4,
  source: "derived",
  effectiveFrom: "2020-01-01",
  training: { kcal: 2550, protein: 150, carbs: 319, fat: 75 },
  rest: { kcal: 2200, protein: 150, carbs: 231, fat: 75 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: {
    effectiveDate: "2020-01-01",
    weightKg: 72,
    weightSource: "weigh-in",
    trainingWeekdays: [1, 3, 5],
    activity: "moderate",
    goal: "recomp",
    goalRateBpWeek: 0,
    formulaName: "profile-energy-v1",
  },
};

type FetchCall = {
  url: string;
  method: string;
  cache: RequestCache | undefined;
  account: string | null;
  body: unknown;
};

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
}

function recordCall(input: RequestInfo | URL, init?: RequestInit): FetchCall {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const headers = new Headers(init?.headers);
  let body: unknown = null;
  if (typeof init?.body === "string") {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = init.body;
    }
  }
  return {
    url,
    method: (init?.method ?? "GET").toUpperCase(),
    cache: init?.cache,
    account: headers.get(ACCOUNT_HEADER),
    body,
  };
}

let hA: AccountHandle;
let calls: FetchCall[];

beforeEach(() => {
  window.localStorage.clear();
  setOnline(true);
  unbindAccount();
  hA = bindAccount(ACCOUNT_A);
  calls = [];
});

afterEach(() => {
  cleanup();
  unbindAccount();
  window.localStorage.clear();
  setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("NutritionReview", () => {
  it("fetches on demand only with no-store, renders current review explanations, and switches to read-only simulations with no decision UI", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      return Response.json(makeReview());
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<NutritionReview h={hA} />);

    // Closed by default: zero HTTP requests before user opens the disclosure.
    expect(calls).toHaveLength(0);
    const toggle = screen.getByRole("button", { name: /Nutrition review/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);

    await screen.findByText("Active target");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: REVIEW_URL,
      method: "GET",
      cache: "no-store",
      account: ACCOUNT_A,
    });

    // Target revision, training/rest calories, and explicit-approval notice.
    expect(screen.getByText("Rev 3")).toBeTruthy();
    expect(screen.getByText("2,450")).toBeTruthy();
    expect(screen.getByText("2,100")).toBeTruthy();
    expect(screen.getByText(/Only approving a proposal changes your targets here/i)).toBeTruthy();

    // Current TDEE, range, source (dataWeight), 28-day counts, and gaps explanation.
    expect(screen.getByText("Current estimate")).toBeTruthy();
    expect(screen.getByText("2,520")).toBeTruthy();
    expect(screen.getByText(/Estimated range 2,380–2,660 kcal\/day/i)).toBeTruthy();
    expect(screen.getByText(/75% from logs · 25% from profile/i)).toBeTruthy();
    expect(screen.getByText("22 / 28")).toBeTruthy();
    expect(screen.getByText("18 / 28")).toBeTruthy();
    expect(screen.getByText("6 / 28")).toBeTruthy();
    expect(screen.getByText(/Missing intake days are treated as unknown, never as 0 kcal/i)).toBeTruthy();
    expect(screen.getByText("Weighted from 22 counted days and 18 weigh-ins.")).toBeTruthy();

    // Current pending ProposalCard is visible in Current view.
    expect(screen.getByRole("button", { name: "Use these" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();

    // Switch to 14-day food gap simulation: read-only, held vs current explained, no decision buttons.
    fireEvent.click(screen.getByRole("button", { name: "14d food gap" }));
    expect(screen.getAllByText("Read-only simulation").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/last 14 days of food logs/i)).toBeTruthy();
    expect(screen.getByText("Estimating")).toBeTruthy();
    expect(screen.queryByText("Current estimate")).toBeNull();
    expect(screen.getByText("2,490")).toBeTruthy();
    expect(screen.getAllByText("14 / 28")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();

    // Switch to 28-day stale simulation: read-only, missing TDEE shown as em-dash (never 0), no decision buttons.
    fireEvent.click(screen.getByRole("button", { name: "28d stale" }));
    expect(screen.getByText(/last 28 days of food logs and weigh-ins/i)).toBeTruthy();
    expect(screen.getByText("No learned TDEE yet")).toBeTruthy();
    expect(screen.queryByText(/from profile/i)).toBeNull();
    expect(screen.getByText("28 / 28")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();

    // Returning to Current shows ProposalCard again.
    fireEvent.click(screen.getByRole("button", { name: "Current" }));
    expect(screen.getByRole("button", { name: "Use these" })).toBeTruthy();

    // Closing and reopening triggers a fresh on-demand fetch rather than reusing cached data.
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it("explains missing profile when target and estimates are null", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      return Response.json({
        date: "2027-03-15",
        target: null,
        current: null,
        partial: null,
        stale: null,
        proposal: null,
      } satisfies NutritionReviewData);
    }));

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));

    await screen.findByText("No active target revision");
    expect(screen.getByText("Missing profile — no TDEE estimate yet")).toBeTruthy();
    expect(screen.getByText(/Complete your profile to start an expenditure estimate/i)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "/sign-in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();
  });

  it("shows em-dash and logging guidance when profile exists with zero 28-day logs", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      return Response.json(makeReview({
        current: {
          status: "burn_in",
          kcal: null,
          low: null,
          high: null,
          qualifiedDays: 0,
          weighInCount: 0,
          missingIntake: 28,
          reason: "Waiting for logged days and weigh-ins",
          dataWeight: 0,
        },
        proposal: null,
      }));
    }));

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));

    await screen.findByText("No 28-day logs yet");
    expect(screen.getByText("No learned TDEE yet")).toBeTruthy();
    expect(screen.getByText(/Log meals and weigh-ins over the next few weeks/i)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "/sign-in" })).toBeNull();
  });

  it("invalidates preview immediately on approval, refreshes target cache + SYNCED_EVENT, and re-reads review", async () => {
    vi.useFakeTimers();
    const secondReview = deferred<Response>();
    let reviewReads = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = recordCall(input, init);
      calls.push(call);
      if (call.url === REVIEW_URL) {
        reviewReads += 1;
        if (reviewReads === 1) return Response.json(makeReview());
        return secondReview.promise;
      }
      if (call.url === `/api/proposals/${PROPOSAL_ID}/decide`) {
        return Response.json({ status: "approved", targetProfileId: REVISION_4_ID });
      }
      if (call.url.startsWith("/api/targets?date=")) {
        return Response.json({
          status: "ready",
          target: {
            id: REVISION_4_ID,
            mode: "grams",
            raisedToFloor: false,
            resolved: { training: APPROVED_REVISION.training, rest: APPROVED_REVISION.rest },
            revision: APPROVED_REVISION,
          },
        });
      }
      throw new Error(`Unexpected fetch: ${call.url}`);
    }));

    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByText("Rev 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use these" }));
    await act(async () => { await Promise.resolve(); });

    const decideCall = calls.find((c) => c.url === `/api/proposals/${PROPOSAL_ID}/decide`);
    expect(decideCall).toMatchObject({
      method: "POST",
      account: ACCOUNT_A,
      body: { decision: "approve", expectedStatus: "pending" },
    });

    // Advance past ProposalCard's confirmation delay so onDecided("approve") fires.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COMMIT_FEEDBACK_MS);
    });

    // Preview must be invalidated immediately while the re-read is still in flight.
    expect(screen.queryByText("Rev 3")).toBeNull();
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();
    expect(screen.getByText("Reading nutrition review…")).toBeTruthy();

    // Target cache refreshed via fetchTargetState(fetch, h), saveStore, and SYNCED_EVENT.
    expect(calls.some((c) => c.url.startsWith("/api/targets?date=") && c.account === ACCOUNT_A)).toBe(true);
    const stored = loadStore();
    expect(stored.settings.activeTargetProfile?.revision).toBe(4);
    expect(stored.settings.activeTargetProfile?.training.kcal).toBe(2550);
    expect(stored.settings.targetHistory?.map((r) => r.id)).toContain(REVISION_4_ID);
    expect(synced).toHaveBeenCalledTimes(1);

    // Complete the post-decision re-read.
    await act(async () => {
      secondReview.resolve(Response.json(makeReview({
        target: { rev: 4, training: 2550, rest: 2200 },
        proposal: null,
      })));
      await Promise.resolve();
    });

    expect(screen.getByText("Rev 4")).toBeTruthy();
    expect(screen.getByText("2,550")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();
    expect(reviewReads).toBe(2);

    window.removeEventListener(SYNCED_EVENT, synced);
  });

  it("refreshes the authoritative revision after a concurrent approval in another tab", async () => {
    vi.useFakeTimers();
    let reviewReads = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = recordCall(input, init);
      calls.push(call);
      if (call.url === REVIEW_URL) {
        reviewReads += 1;
        return Response.json(makeReview({ proposal: reviewReads === 1 ? makeReview().proposal : null }));
      }
      if (call.url === `/api/proposals/${PROPOSAL_ID}/decide`) {
        return Response.json({ error: "conflict", message: "Proposal already decided." }, { status: 409 });
      }
      if (call.url.startsWith("/api/targets?date=")) {
        return Response.json({
          status: "ready",
          target: {
            id: REVISION_4_ID,
            mode: "grams",
            raisedToFloor: false,
            resolved: { training: APPROVED_REVISION.training, rest: APPROVED_REVISION.rest },
            revision: APPROVED_REVISION,
          },
        });
      }
      throw new Error(`Unexpected fetch: ${call.url}`);
    }));

    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COMMIT_FEEDBACK_MS);
    });

    expect(screen.getByText("Review refreshed.")).toBeTruthy();
    expect(loadStore().settings.activeTargetProfile?.revision).toBe(4);
    expect(synced).toHaveBeenCalledTimes(1);
    expect(reviewReads).toBe(2);
    expect(screen.queryByRole("button", { name: "Use these" })).toBeNull();

    window.removeEventListener(SYNCED_EVENT, synced);
  });

  it("drops displayed preview immediately on account switch and blocks stale target cache writes", async () => {
    vi.useFakeTimers();
    const targetRead = deferred<Response>();
    let reviewReads = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = recordCall(input, init);
      calls.push(call);
      if (call.url === REVIEW_URL) {
        reviewReads += 1;
        return Response.json(makeReview());
      }
      if (call.url === `/api/proposals/${PROPOSAL_ID}/decide`) {
        return Response.json({ status: "approved", targetProfileId: REVISION_4_ID });
      }
      if (call.url.startsWith("/api/targets?date=")) {
        return targetRead.promise;
      }
      throw new Error(`Unexpected fetch: ${call.url}`);
    }));

    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);

    const { rerender } = render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("Rev 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Use these" }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COMMIT_FEEDBACK_MS);
    });

    // Switch account while Account A's target refresh is still in flight.
    let hB!: AccountHandle;
    await act(async () => {
      unbindAccount();
      hB = bindAccount(ACCOUNT_B);
    });

    // Account A's component unmounts immediately and leaves no stale numbers visible.
    expect(screen.queryByText("Rev 3")).toBeNull();
    expect(screen.queryByRole("button", { name: /Nutrition review/i })).toBeNull();

    // Resolving Account A's late /api/targets response must not pollute Account B's store or fire SYNCED_EVENT.
    await act(async () => {
      targetRead.resolve(Response.json({
        status: "ready",
        target: {
          id: REVISION_4_ID,
          mode: "grams",
          raisedToFloor: false,
          resolved: { training: APPROVED_REVISION.training, rest: APPROVED_REVISION.rest },
          revision: APPROVED_REVISION,
        },
      }));
      await Promise.resolve();
    });

    expect(loadStore().settings.activeTargetProfile).toBeUndefined();
    expect(synced).not.toHaveBeenCalled();

    // Mounting Account B starts closed with zero cached data from Account A.
    rerender(<NutritionReview h={hB} />);
    expect(screen.getByRole("button", { name: /Nutrition review/i }).getAttribute("aria-expanded")).toBe("false");
    expect(reviewReads).toBe(2);

    window.removeEventListener(SYNCED_EVENT, synced);
  });

  it("drops an in-flight review response from Account A after switching to Account B", async () => {
    const slowA = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      return slowA.promise;
    }));

    const { rerender } = render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));
    await screen.findByText("Reading nutrition review…");

    let hB!: AccountHandle;
    await act(async () => {
      unbindAccount();
      hB = bindAccount(ACCOUNT_B);
    });
    rerender(<NutritionReview h={hB} />);

    // Resolving Account A's late response must never display Account A's review under Account B.
    await act(async () => {
      slowA.resolve(Response.json(makeReview()));
      await Promise.resolve();
    });

    expect(screen.queryByText("Active target")).toBeNull();
    expect(screen.queryByText("Rev 3")).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].account).toBe(ACCOUNT_A);
  });

  it("ignores stale out-of-order responses when a newer refresh finishes first", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    let n = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      n += 1;
      if (n === 1) return Response.json(makeReview({ target: { rev: 1, training: 2100, rest: 1800 }, proposal: null }));
      if (n === 2) return first.promise;
      return second.promise;
    }));

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));
    await screen.findByText("Rev 1");

    // Trigger request #2 (slow), then close/reopen to trigger request #3 (newer).
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const toggle = screen.getByRole("button", { name: /Nutrition review/i });
    fireEvent.click(toggle);
    fireEvent.click(toggle);

    await act(async () => {
      second.resolve(Response.json(makeReview({ target: { rev: 5, training: 2600, rest: 2250 }, proposal: null })));
      await Promise.resolve();
    });
    await screen.findByText("Rev 5");

    // Stale request #2 resolves late — must NOT overwrite Rev 5.
    await act(async () => {
      first.resolve(Response.json(makeReview({ target: { rev: 2, training: 2200, rest: 1900 }, proposal: null })));
      await Promise.resolve();
    });

    expect(screen.getByText("Rev 5")).toBeTruthy();
    expect(screen.queryByText("Rev 2")).toBeNull();
  });

  it("handles server errors, schema validation failures, and offline state with retry recovery", async () => {
    let attempt = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      attempt += 1;
      if (attempt === 1) return Response.json({ error: "server_error" }, { status: 500 });
      if (attempt === 2) return Response.json({ date: "bad-date", target: { rev: -1 } });
      return Response.json(makeReview({ proposal: null }));
    }));

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));

    // 1. Server 500 -> error notice with retry.
    await screen.findByText("Couldn't read nutrition review");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    // 2. Invalid schema body -> error notice with retry.
    await screen.findByText("Couldn't read nutrition review");
    expect(attempt).toBe(2);

    // 3. Offline -> offline notice without issuing a fetch.
    setOnline(false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Nutrition review needs a connection");
    expect(attempt).toBe(2);

    // 4. Back online -> retry recovers and renders data.
    setOnline(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Active target");
    expect(screen.getByText("Rev 3")).toBeTruthy();
    expect(attempt).toBe(3);
  });

  it("accepts non-positive estimate.low (e.g. -10 and 0) without failing schema parse and omits invalid range text", async () => {
    const base = makeReview({ proposal: null });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(recordCall(input, init));
      return Response.json(makeReview({
        proposal: null,
        current: { ...base.current!, low: -10, high: 3700 },
        partial: { ...base.partial!, low: 0, high: 3200 },
      }));
    }));

    render(<NutritionReview h={hA} />);
    fireEvent.click(screen.getByRole("button", { name: /Nutrition review/i }));

    await screen.findByText("Active target");
    expect(screen.queryByText("Couldn't read nutrition review")).toBeNull();
    expect(screen.getByText("2,520")).toBeTruthy();
    expect(screen.queryByText(/Estimated range/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "14d food gap" }));
    expect(screen.getByText("2,490")).toBeTruthy();
    expect(screen.queryByText(/Estimated range/i)).toBeNull();
  });
});
