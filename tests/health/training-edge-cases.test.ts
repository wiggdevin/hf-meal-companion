// @vitest-environment jsdom
/**
 * JADOS 05a post-review edge cases: multi-tab locks without Web Locks, set timestamp bounds,
 * TrainingStore microtask sync race, and monotonic clock trackers.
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
import { at, ZONE } from "@/tests/fixtures/jados-health/training";
import { ACCT_A as UA, ACCT_B as UB, detOp, finOp, setAdd, setDone } from "./_training_fixtures";

describe("multi-tab lock fallback without Web Locks", () => {
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  beforeEach(() => { localStorage.clear(); Object.defineProperty(navigator, "locks", { value: undefined, configurable: true }); });
  afterEach(() => {
    if (originalLocks) Object.defineProperty(navigator, "locks", originalLocks);
    else delete (navigator as { locks?: unknown }).locks;
  });
  it("serializes concurrent writes via localStorage lease, reclaims expired leases, and isolates per-account ledgers", async () => {
    const [tabA, tabB] = [createTabId(), createTabId()];
    const events: string[] = [];
    let [active, maxConcurrent] = [0, 0];
    const work = (label: string, ms: number) => async () => {
      maxConcurrent = Math.max(maxConcurrent, ++active);
      events.push(`start:${label}`);
      await new Promise((r) => setTimeout(r, ms));
      events.push(`end:${label}`);
      active -= 1;
      return label;
    };
    const res = await Promise.all([
      withCrossTabLock("test-training-lock", work("A", 35), { tabId: tabA }),
      withCrossTabLock("test-training-lock", work("B", 10), { tabId: tabB }),
    ]);
    expect([res, maxConcurrent, events, localStorage.getItem(tabLockKey("test-training-lock"))])
      .toEqual([["A", "B"], 1, ["start:A", "end:A", "start:B", "end:B"], null]);
    localStorage.setItem(tabLockKey("stale-lock"), JSON.stringify({ owner: "crashed:1", tabId: "crashed", expiresAt: Date.now() - 1000 }));
    expect([await withCrossTabLock("stale-lock", async () => "reclaimed", { tabId: tabB }), localStorage.getItem(tabLockKey("stale-lock"))])
      .toEqual(["reclaimed", null]);
    const tagA = deviceTagForTab(tabA);
    expect([isAnotherTabTag(tagA, tabA), isAnotherTabTag(tagA, tabB),
      isAnotherTabTag("tab:otherdevice123456:tab1234567890ab", tabB), isAnotherTabTag(undefined, tabB)])
      .toEqual([false, true, false, false]);
    recordTabActivity({ userId: UA, sessionId: "sess-a", action: "write", tabId: tabA });
    recordTabActivity({ userId: UB, sessionId: "sess-b", action: "write", tabId: tabA });
    expect([localStorage.getItem(tabLedgerKey(UA)) !== null, localStorage.getItem(tabLedgerKey(UB)) !== null,
      wasTouchedByOtherTab(UA, "sess-a", { myTabId: tabB }), wasTouchedByOtherTab(UB, "sess-b", { myTabId: tabB }),
      wasTouchedByOtherTab(UA, "sess-a", { myTabId: tabA }), wasTouchedByOtherTab(UB, "sess-a", { myTabId: tabB })])
      .toEqual([true, true, true, true, false, false]);
    eraseAccountStorage(UA);
    expect([localStorage.getItem(tabLedgerKey(UA)), wasTouchedByOtherTab(UA, "sess-a", { myTabId: tabB }),
      wasTouchedByOtherTab(UB, "sess-b", { myTabId: tabB })]).toEqual([null, false, true]);
  });
});

describe("timestamps, microtask sync race, and monotonic clocks", () => {
  afterEach(() => { unbindAccount(); });
  it("clamps set timestamps on earlier finish, earlier details edit, and legacy rows on read", () => {
    const [s1, s2] = [randomUUID(), randomUUID()];
    const start = startSession({ id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, at(0));
    const session = applyOps(start, [
      setAdd(s1, "Squat", at(10), { load: 100, unit: "kg", reps: 5 }), setDone(s1, 1, at(15)),
      setAdd(s2, "Squat", at(35), { load: 100, unit: "kg", reps: 5 }), setDone(s2, 1, at(40)),
      { opId: randomUUID(), at: at(42).toISOString(), type: "set_remove", setId: s2, baseRev: 2 },
    ], at(45)).session;
    const givenEnd = at(20).toISOString();
    const fin = applyOp(session, { opId: randomUUID(), at: givenEnd, type: "finish", endGiven: true }, at(50));
    expect([fin.rejection, fin.session!.endedAt, trainingSessionSchema.parse(fin.session)]).toEqual([null, givenEnd, fin.session]);
    for (const s of fin.session!.sets) {
      expect(Date.parse(s.addedAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
      if (s.doneAt !== null) expect(Date.parse(s.doneAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
      if (s.removedAt !== null) expect(Date.parse(s.removedAt)).toBeLessThanOrEqual(Date.parse(givenEnd));
    }
    const finished = applyOp(session, finOp(at(45)), at(45)).session!;
    const earlierEnd = at(25).toISOString();
    const edited = applyOp(finished, detOp(finished.detailsRev, { endedAt: earlierEnd }, at(50)), at(50));
    expect([edited.rejection, edited.session!.endedAt, edited.session!.sets[0].doneAt, edited.session!.sets[1].addedAt,
      edited.session!.sets[1].doneAt, edited.session!.sets[1].removedAt, setTimestampsWithinEnd(edited.session!),
      trainingSessionSchema.parse(edited.session)])
      .toEqual([null, earlierEnd, at(15).toISOString(), earlierEnd, earlierEnd, earlierEnd, true, edited.session]);
    const legacy = { ...finished, endedAt: earlierEnd };
    const parsed = trainingSessionSchema.safeParse(legacy);
    expect([setTimestampsWithinEnd(legacy), parsed.success, setTimestampsWithinEnd(parsed.data!),
      parsed.data!.sets[1].addedAt, parsed.data!.sets[1].doneAt, parsed.data!.sets[1].removedAt, clampSetTimestamps(legacy)])
      .toEqual([false, true, true, earlierEnd, earlierEnd, earlierEnd, parsed.data]);
  });
  it("never drops a sync(true) on the microtask boundary and keeps elapsed/countdown trackers monotonic", async () => {
    const h = bindAccount("33333333-3333-4333-8333-333333333333");
    let [drainCalls, openLiveCalls] = [0, 0];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => { releaseFirst = r; });
    const client = {
      localTrainingSessions: vi.fn(async () => []),
      drainTrainingSessions: vi.fn(async () => { if (++drainCalls === 1) await gate; }),
      openLiveTrainingSession: vi.fn(async () => { openLiveCalls += 1; return { live: null, unreadable: null, recent: [] }; }),
    } as unknown as TrainingClient;
    const store = createTrainingStore(h, client, createTabId());
    const p1 = store.sync(false); releaseFirst(); await p1.then(() => store.sync(true));
    expect([drainCalls >= 2, openLiveCalls]).toEqual([true, 1]);
    const [el, cd, key] = [createElapsedTracker(), createCountdownTracker(), "2027-11-07T06:01:30.000Z:90"];
    expect([el(at(10), 600, false, 10_000), el(at(-50), 0, false, 10_000), el(at(-49.25), 0, false, 55_000),
      el(at(-48.75), 0, true, 85_000), el(at(-48.5), 0, false, 100_000), el(at(15), 900, false, 100_000),
      el(at(15), -30, false, 100_000), cd(at(10), 90_000, key, 90_000, 1_000), cd(at(10.5), 60_000, key, 90_000, 31_000),
      cd(at(5.5), 90_000, key, 90_000, 31_000), cd(at(5.83), 90_000, key, 90_000, 51_000),
      cd(at(6.67), 90_000, key, 90_000, 101_000), cd(at(6.67), 120_000, "2027-11-07T06:05:00.000Z:120", 120_000, 101_000)])
      .toEqual([600, 600, 645, 645, 660, 900, 0, 90_000, 60_000, 60_000, 40_000, 0, 120_000]);
  });
});
