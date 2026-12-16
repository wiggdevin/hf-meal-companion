// @vitest-environment jsdom
/**
 * Unit regression tests for JADOS 05a post-review edge cases:
 * - Multi-tab lock serialization without Web Locks (`lib/training/tab-lock.ts`)
 * - Set timestamp bounds in `lib/training/session.ts` and `lib/training/schema.ts`
 * - Monotonic elapsed & countdown trackers (`components/training/useClock.ts`)
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCountdownTracker, createElapsedTracker } from "@/components/training/useClock";
import { createTrainingStore, type TrainingClient } from "@/components/training/store";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { eraseAccountStorage } from "@/lib/device/erase";
import { clampSetTimestamps, setTimestampsWithinEnd, trainingSessionSchema } from "@/lib/training/schema";
import { applyOp, applyOps, startSession } from "@/lib/training/session";
import {
  createTabId, deviceTagForTab, isAnotherTabTag, recordTabActivity, tabLedgerKey, tabLockKey,
  wasTouchedByOtherTab, withCrossTabLock,
} from "@/lib/training/tab-lock";
import { at, op, ZONE } from "@/tests/fixtures/jados-health/training";

describe("multi-tab lock fallback without Web Locks", () => {
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
  });

  afterEach(() => {
    if (originalLocks) Object.defineProperty(navigator, "locks", originalLocks);
    else delete (navigator as { locks?: unknown }).locks;
  });

  it("serializes concurrent writes from two tabs using localStorage lease + wakeup", async () => {
    const tabA = createTabId();
    const tabB = createTabId();
    const events: string[] = [];
    let active = 0;
    let maxConcurrent = 0;

    const work = (label: string, delayMs: number) => async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      events.push(`start:${label}`);
      await new Promise((r) => setTimeout(r, delayMs));
      events.push(`end:${label}`);
      active -= 1;
      return label;
    };

    const [a, b] = await Promise.all([
      withCrossTabLock("test-training-lock", work("A", 35), { tabId: tabA }),
      withCrossTabLock("test-training-lock", work("B", 10), { tabId: tabB }),
    ]);

    expect([a, b]).toEqual(["A", "B"]);
    expect(maxConcurrent).toBe(1);
    expect(events).toEqual(["start:A", "end:A", "start:B", "end:B"]);
    expect(localStorage.getItem(tabLockKey("test-training-lock"))).toBeNull();
  });

  it("reclaims an expired lease left behind by a crashed tab", async () => {
    const tabB = createTabId();
    localStorage.setItem(
      tabLockKey("stale-lock"),
      JSON.stringify({ owner: "crashed:1", tabId: "crashed", expiresAt: Date.now() - 1000 }),
    );
    const result = await withCrossTabLock("stale-lock", async () => "reclaimed", { tabId: tabB });
    expect(result).toBe("reclaimed");
    expect(localStorage.getItem(tabLockKey("stale-lock"))).toBeNull();
  });

  it("isolates the tab ledger per account and clears it on eraseAccountStorage", () => {
    const tabA = createTabId();
    const tabB = createTabId();
    const userA = "11111111-1111-4111-8111-111111111111";
    const userB = "22222222-2222-4222-8222-222222222222";
    recordTabActivity({ userId: userA, sessionId: "sess-a", action: "write", tabId: tabA });
    recordTabActivity({ userId: userB, sessionId: "sess-b", action: "write", tabId: tabA });

    expect(localStorage.getItem(tabLedgerKey(userA))).not.toBeNull();
    expect(localStorage.getItem(tabLedgerKey(userB))).not.toBeNull();
    expect(wasTouchedByOtherTab(userA, "sess-a", { myTabId: tabB })).toBe(true);
    expect(wasTouchedByOtherTab(userB, "sess-b", { myTabId: tabB })).toBe(true);

    // Deleting user A removes user A's ledger without touching user B's.
    eraseAccountStorage(userA);
    expect(localStorage.getItem(tabLedgerKey(userA))).toBeNull();
    expect(wasTouchedByOtherTab(userA, "sess-a", { myTabId: tabB })).toBe(false);
    expect(wasTouchedByOtherTab(userB, "sess-b", { myTabId: tabB })).toBe(true);
  });

  it("distinguishes another tab on this device from this tab and from another device", () => {
    const tabA = createTabId();
    const tabB = createTabId();
    const tagA = deviceTagForTab(tabA);

    expect(isAnotherTabTag(tagA, tabA)).toBe(false);
    expect(isAnotherTabTag(tagA, tabB)).toBe(true);
    expect(isAnotherTabTag("tab:otherdevice123456:tab1234567890ab", tabB)).toBe(false);
    expect(isAnotherTabTag(undefined, tabB)).toBe(false);

    recordTabActivity({ userId: "user-1", sessionId: "sess-1", action: "write", tabId: tabA });
    expect(wasTouchedByOtherTab("user-1", "sess-1", { myTabId: tabB })).toBe(true);
    expect(wasTouchedByOtherTab("user-1", "sess-1", { myTabId: tabA })).toBe(false);
    expect(wasTouchedByOtherTab("user-2", "sess-1", { myTabId: tabB })).toBe(false);
  });
});

describe("set timestamp bounds against session endedAt", () => {
  function liftWithTwoSets() {
    const start = startSession(
      { id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() },
      at(0),
    );
    const set1 = randomUUID();
    const set2 = randomUUID();
    const { session } = applyOps(
      start,
      [
        op({ type: "set_add", setId: set1, exercise: "Squat", fields: { load: 100, unit: "kg", reps: 5 } }, at(10)),
        op({ type: "set_complete", setId: set1, baseRev: 1 }, at(15)),
        op({ type: "set_add", setId: set2, exercise: "Squat", fields: { load: 100, unit: "kg", reps: 5 } }, at(35)),
        op({ type: "set_complete", setId: set2, baseRev: 1 }, at(40)),
        op({ type: "set_remove", setId: set2, baseRev: 2 }, at(42)),
      ],
      at(45),
    );
    return { session, set1, set2 };
  }

  it("clamps set addedAt, doneAt, and removedAt when finishing with an earlier user-given endedAt", () => {
    const { session } = liftWithTwoSets();
    const givenEnd = at(20).toISOString();
    const res = applyOp(session, op({ type: "finish", endGiven: true }, at(20)), at(50));
    expect(res.rejection).toBeNull();
    const done = res.session!;
    expect(done.endedAt).toBe(givenEnd);
    for (const s of done.sets) {
      expect(Date.parse(s.addedAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
      if (s.doneAt !== null) expect(Date.parse(s.doneAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
      if (s.removedAt !== null) expect(Date.parse(s.removedAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
    }
    expect(trainingSessionSchema.parse(done)).toEqual(done);
  });

  it("clamps set timestamps when details edit moves endedAt earlier on a finished session", () => {
    const { session } = liftWithTwoSets();
    const finished = applyOp(session, op({ type: "finish" }, at(45)), at(45)).session!;
    expect(finished.sets[1].doneAt).toBe(at(40).toISOString());

    const earlierEnd = at(25).toISOString();
    const edited = applyOp(
      finished,
      op({ type: "details", baseRev: finished.detailsRev, patch: { endedAt: earlierEnd } }, at(50)),
      at(50),
    );
    expect(edited.rejection).toBeNull();
    const updated = edited.session!;
    expect(updated.endedAt).toBe(earlierEnd);
    expect(updated.sets[0].doneAt).toBe(at(15).toISOString()); // untouched: <= 25m
    expect(updated.sets[1].addedAt).toBe(earlierEnd); // clamped from 35m -> 25m
    expect(updated.sets[1].doneAt).toBe(earlierEnd); // clamped from 40m -> 25m
    expect(updated.sets[1].removedAt).toBe(earlierEnd); // clamped from 42m -> 25m
    expect(setTimestampsWithinEnd(updated)).toBe(true);
    expect(trainingSessionSchema.parse(updated)).toEqual(updated);
  });

  it("backwards-compatibly normalizes pre-existing finished rows carrying set times after endedAt on read", () => {
    const { session } = liftWithTwoSets();
    const finished = applyOp(session, op({ type: "finish" }, at(45)), at(45)).session!;
    const legacyRow = {
      ...finished,
      endedAt: at(25).toISOString(), // set 2 still has addedAt=35m, doneAt=40m, removedAt=42m
    };
    expect(setTimestampsWithinEnd(legacyRow)).toBe(false);
    const parsed = trainingSessionSchema.safeParse(legacyRow);
    expect(parsed.success).toBe(true);
    expect(setTimestampsWithinEnd(parsed.data!)).toBe(true);
    expect(parsed.data!.sets[1].addedAt).toBe(at(25).toISOString());
    expect(parsed.data!.sets[1].doneAt).toBe(at(25).toISOString());
    expect(parsed.data!.sets[1].removedAt).toBe(at(25).toISOString());
    expect(clampSetTimestamps(legacyRow)).toEqual(parsed.data);
  });
});

describe("TrainingStore sync() reconnect microtask race", () => {
  afterEach(() => { unbindAccount(); });

  it("never drops a sync(true) arriving on the microtask boundary as an earlier sync(false) exits", async () => {
    const h = bindAccount("33333333-3333-4333-8333-333333333333");
    let drainCalls = 0;
    let openLiveCalls = 0;
    let releaseFirstDrain!: () => void;
    const firstDrainDone = new Promise<void>((r) => { releaseFirstDrain = r; });

    const client = {
      localTrainingSessions: vi.fn(async () => []),
      drainTrainingSessions: vi.fn(async () => {
        drainCalls += 1;
        if (drainCalls === 1) await firstDrainDone;
      }),
      openLiveTrainingSession: vi.fn(async () => {
        openLiveCalls += 1;
        return { live: null, unreadable: null, recent: [] };
      }),
    } as unknown as TrainingClient;

    const store = createTrainingStore(h, client, createTabId());
    const p1 = store.sync(false);
    releaseFirstDrain();
    // Schedule sync(true) on the microtask immediately after p1 settles — the exact window where
    // a chained `.finally(() => { running = null })` used to drop `wanted = "send and read"`.
    const p2 = p1.then(() => store.sync(true));
    await p2;

    expect(drainCalls).toBeGreaterThanOrEqual(2);
    expect(openLiveCalls).toBe(1);
  });
});

describe("monotonic clock trackers for DST and backward wall-clock jumps", () => {
  it("elapsed tracker keeps advancing on performance.now() delta during a backward jump and pauses cleanly", () => {
    const track = createElapsedTracker();
    expect(track(at(10), 600, false, 10_000)).toBe(600);
    // Wall clock jumps backwards by 60 minutes (e.g. backward clock adjustment).
    expect(track(at(-50), 0, false, 10_000)).toBe(600);
    // 45 real monotonic seconds pass while active.
    expect(track(at(-49.25), 0, false, 55_000)).toBe(645);
    // Paused for 30 real monotonic seconds: elapsed holds steady.
    expect(track(at(-48.75), 0, true, 85_000)).toBe(645);
    // Resumed for 15 real monotonic seconds: resumes ticking from 645 -> 660.
    expect(track(at(-48.5), 0, false, 100_000)).toBe(660);
    // Wall clock catches up past monotonic value: returns to wall clock.
    expect(track(at(15), 900, false, 100_000)).toBe(900);
    // Never negative even on bad input.
    expect(track(at(15), -30, false, 100_000)).toBe(0);
  });

  it("countdown tracker counts down monotonically on backward wall-clock jump and clamps >= 0", () => {
    const track = createCountdownTracker();
    const key = "2027-11-07T06:01:30.000Z:90";
    expect(track(at(10), 90_000, key, 90_000, 1_000)).toBe(90_000);
    expect(track(at(10.5), 60_000, key, 90_000, 31_000)).toBe(60_000);
    // Wall clock jumps back 5 minutes; remaining wall ms would jump back to 90_000 without monotonic tracking.
    expect(track(at(5.5), 90_000, key, 90_000, 31_000)).toBe(60_000);
    // 20 real monotonic seconds pass -> 40_000 ms left.
    expect(track(at(5.83), 90_000, key, 90_000, 51_000)).toBe(40_000);
    // 50 more real monotonic seconds pass -> clamped to 0, never negative.
    expect(track(at(6.67), 90_000, key, 90_000, 101_000)).toBe(0);
    // Starting a new rest resets cleanly.
    expect(track(at(6.67), 120_000, "2027-11-07T06:05:00.000Z:120", 120_000, 101_000)).toBe(120_000);
  });
});

// Keep vi referenced cleanly for linter.
void vi;
