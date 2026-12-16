// @vitest-environment jsdom
/**
 * JADOS 05a resilience regression tests covering the post-review Train edge cases:
 * 1. Multi-tab safety & "another tab on this device" vs "your other device" wording
 * 2. Cross-device finish/discard during an unresolved local edit conflict
 * 3. Finished SessionReview auto-refresh on offline -> online reconnect
 * 4. Run/ride distance conflict explicit choice (Keep theirs vs Use mine)
 * 5. Monotonic clock progression during backward wall-clock jumps in SessionHeader & RestTimer
 */
import { act, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openLiveTrainingSession, recordTrainingOp, startTrainingSession } from "@/lib/training/sessions-client";
import { createTabId, deviceTagForTab, recordTabActivity } from "@/lib/training/tab-lock";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, ZONE } from "@/tests/fixtures/jados-health/training";
import { clock, db, elsewhere, h, held, net, opts, pickUp, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, elapsed, figures, gone, lift, openTrain, restLeft, sees, setUpScreen, signal, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

setUpScreen();
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

const SAVED = "Saved to your account.";
const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

describe("multi-tab notices vs other device", () => {
  it("calls a conflict caused by a sibling tab 'another tab on this device'", async () => {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await button("Complete Set 1 of Squat");
    await sees(SAVED);
    const { id, sets: [set] } = (await held())[0].session;

    // Simulate a second tab on this same device updating the set first.
    const siblingTab = createTabId();
    const siblingTag = deviceTagForTab(siblingTab);
    await elsewhere(id, op({ type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 }, device: siblingTag }, at(1)));
    recordTabActivity({ userId: USER_ID, sessionId: id, action: "write", tabId: siblingTab });

    // Local tab tries to complete on stale rev 1 while offline, then reconnects.
    await signal("offline");
    clock(2);
    await tap("Complete Set 1 of Squat");
    await signal("online");

    await sees("Not saved to your account: a completed set of Squat");
    await sees("Another tab on this device changed the same thing first. Its version is kept.");
    expect(document.body.textContent).not.toContain("Your other device changed the same thing first");
  });

  it("calls an ended session finished by a sibling tab 'in another tab on this device'", async () => {
    await lift();
    await sees(SAVED);
    const { id } = (await held())[0].session;

    const siblingTab = createTabId();
    const siblingTag = deviceTagForTab(siblingTab);
    clock(15);
    await elsewhere(id, op({ type: "finish", device: siblingTag }, at(15)));
    recordTabActivity({ userId: USER_ID, sessionId: id, action: "end", tabId: siblingTab });

    await wait(16);
    await sees("Your session was finished in another tab on this device");
    expect(document.body.textContent).not.toContain("on your other device");
  });

  it("calls an active-session block caused by a sibling tab 'in another tab on this device'", async () => {
    const siblingTab = createTabId();
    // Sibling tab starts a session on the server and records its start in the device ledger.
    await pickUp("tablet");
    const { session: other } = await startTrainingSession(
      h,
      { kind: "lift", origin: "web", tz: ZONE },
      { ...opts(), tabId: siblingTab },
    );
    await sync();
    // Switch back to primary phone IDB while keeping same device localStorage ledger.
    await pickUp("phone");
    recordTabActivity({ userId: USER_ID, sessionId: other.id, action: "start", tabId: siblingTab });
    net.signal = "offline";
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    await signal("online");

    await sees("Waiting for another session to end");
    await sees(/session in another tab on this device is finished or discarded/);
  });
});

describe("cross-device finish or discard during an unresolved local edit conflict", () => {
  async function liveWithConflict() {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await button("Complete Set 1 of Squat");
    await sees(SAVED);
    const { id, sets: [set] } = (await held())[0].session;

    // Another device updates the set first -> causes an unresolved stale conflict on this phone.
    await elsewhere(id, op({ type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }, at(1)));
    await signal("offline");
    clock(2);
    await tap("Complete Set 1 of Squat");
    await signal("online");
    await sees("Not saved to your account: a completed set of Squat");
    await button("Finish lift"); // still live while conflict is unresolved
    return id;
  }

  it("transitions out of live banner with a resolution notice when another device finishes", async () => {
    const id = await liveWithConflict();
    clock(20);
    await elsewhere(id, op({ type: "finish" }, at(20)));

    // Sync pull runs while the local conflict is still unresolved.
    await wait(21);
    await sees("Your session was finished on your other device");
    await sees(/Your unresolved edits from this phone are listed above/);
    await button("Start lift");
    expect(screen.queryByRole("button", { name: "Finish lift" })).toBeNull();
    // The unresolved conflict stays visible and dismissible.
    await sees(/Not saved to your account: a completed set of Squat/);
    await tap("See what was recorded");
    await button("Correct details");
  });

  it("transitions out of live banner when another device discards during an unresolved conflict", async () => {
    const id = await liveWithConflict();
    clock(20);
    await elsewhere(id, op({ type: "discard" }, at(20)));

    await wait(21);
    await sees("Your session was ended on your other device");
    await sees(/Your unresolved edits from this phone are listed above/);
    await button("Start lift");
    expect(screen.queryByRole("button", { name: "Finish lift" })).toBeNull();
    await sees(/Not saved to your account: a completed set of Squat/);
  });
});

describe("finished SessionReview refresh on reconnect", () => {
  it("refreshes edits made elsewhere when a finished review is left open across offline -> online", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(30);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    await sees(SAVED);
    expect(recorded("Effort")).toBe("Unknown");
    const { id } = (await held())[0].session;

    // Go offline while leaving SessionReview open.
    await signal("offline");

    // Another device edits effort and notes on the finished session.
    await elsewhere(id, op({ type: "details", baseRev: 1, patch: { rpe: 8, notes: "Felt strong" } }, at(32)));

    // Reconnect without closing SessionReview.
    await signal("online");

    await waitFor(() => expect(recorded("Effort")).toBe("8 of 10"));
    await sees("Felt strong");
  });

  it("fires only one import-link read on a real navigator.onLine false -> true transition", async () => {
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
    let onLine = true;
    Object.defineProperty(navigator, "onLine", { get: () => onLine, configurable: true });
    try {
      await lift();
      await figures("60", "5");
      await tap("Complete set 1");
      await button("Complete set 2");
      clock(30);
      await tap("Finish lift");
      await confirm("Finish");
      await button("Correct details");
      await sees(SAVED);

      // Go offline via both navigator.onLine and event.
      onLine = false;
      await signal("offline");
      net.requests.length = 0;

      // Reconnect via both navigator.onLine and event.
      onLine = true;
      await signal("online");
      await waitFor(() => expect(net.requests.some((r) => r.includes("/import-link"))).toBe(true));
      // Give any accidental duplicate effect a turn to settle.
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      const importLinkGets = net.requests.filter((r) => r.startsWith("GET ") && r.includes("/import-link"));
      expect(importLinkGets).toHaveLength(1);
    } finally {
      if (origOnLine) Object.defineProperty(navigator, "onLine", origOnLine);
      else delete (navigator as { onLine?: unknown }).onLine;
    }
  });
});

describe("run and ride distance conflict handling", () => {
  async function conflictingDistance(kind: "run" | "ride") {
    const { session } = await startTrainingSession(h, { kind, origin: "web", tz: ZONE }, opts());
    await sync();
    await openTrain();
    await tap("km");
    type("Distance (optional)", "4");
    await elsewhere(session.id, op({ type: "details", baseRev: 1, patch: { distanceM: 6000 } }, at(5)));
    await wait(30);
    await waitFor(async () => expect((await held())[0].session.details.distanceM).toBe(6000));
    await tap(`Finish ${kind}`);
    await confirm("Finish");
    await sees(`Two distances were entered for this ${kind}`);
    await button("Keep 6 km");
    await button("Use 4 km");
    expect(recorded("Distance")).toBe("6 km");
    return session.id;
  }

  it("lets the person choose their distance ('Use 4 km') and updates the account", async () => {
    await conflictingDistance("run");
    await tap("Use 4 km");
    await waitFor(() => expect(recorded("Distance")).toBe("4 km"));
    await gone("Two distances were entered for this run");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 4000 }]));
  });

  it("lets the person keep the other device's distance ('Keep 6 km') on a ride", async () => {
    await conflictingDistance("ride");
    await tap("Keep 6 km");
    await gone("Two distances were entered for this ride");
    expect(recorded("Distance")).toBe("6 km");
    expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 6000 }]);
  });

  it("surfaces distance conflict choice when two devices edit a finished run's distance at the same rev", async () => {
    clock(30);
    const { session } = await startTrainingSession(
      h,
      { kind: "run", origin: "web", tz: ZONE, startedAt: at(0).toISOString() },
      opts(),
      (s) => [{ type: "finish", at: at(30).toISOString(), baseRev: s.detailsRev, details: { distanceM: 5000 } }],
    );
    await sync();
    await openTrain();
    await tap(/Run.*Mar 10/);
    await button("Correct details");
    await sees(SAVED);

    // Offline edit on this phone at detailsRev 2 (5 km -> 7 km).
    await signal("offline");
    await tap("Correct details");
    await tap("km");
    type("Distance (optional)", "7");
    await tap("Save details");
    await waitFor(() => expect(recorded("Distance")).toBe("7 km"));

    // Meanwhile another device edited distance at the same detailsRev 2 (5 km -> 6 km).
    clock(35);
    await elsewhere(session.id, op({ type: "details", baseRev: 2, patch: { distanceM: 6000 } }, at(35)));

    // Reconnect: server keeps 6 km, flags conflict, and SessionReview offers explicit choice.
    await signal("online");
    await sees("Two distances were entered for this run");
    await button("Keep 6 km");
    await button("Use 7 km");
    expect(recorded("Distance")).toBe("6 km");

    await tap("Use 7 km");
    await waitFor(() => expect(recorded("Distance")).toBe("7 km"));
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 7000 }]));
  });

  it("preserves other refused fields (e.g. effort) bundled in the same conflicted op when resolving distance", async () => {
    clock(30);
    const { session } = await startTrainingSession(
      h,
      { kind: "run", origin: "web", tz: ZONE, startedAt: at(0).toISOString() },
      opts(),
      (s) => [{ type: "finish", at: at(30).toISOString(), baseRev: s.detailsRev, details: { distanceM: 5000 } }],
    );
    await sync();
    await openTrain();
    await tap(/Run.*Mar 10/);
    await button("Correct details");
    await sees(SAVED);

    // Offline edit bundles BOTH distance (7 km) AND effort (9) in one details op at rev 2.
    await signal("offline");
    await tap("Correct details");
    await tap("km");
    type("Distance (optional)", "7");
    type("Effort, 1 to 10 (optional)", "9");
    await tap("Save details");
    await waitFor(() => expect(recorded("Distance")).toBe("7 km"));

    // Another device edits distance to 6 km at rev 2 first.
    clock(35);
    await elsewhere(session.id, op({ type: "details", baseRev: 2, patch: { distanceM: 6000 } }, at(35)));
    await signal("online");

    await sees("Two distances were entered for this run");
    await tap("Keep 6 km");
    await gone("Two distances were entered for this run");

    // Distance conflict is resolved, while the refused effort (9) remains visible until dismissed!
    await sees(/Not saved to your account: a correction to the session's details \(effort 9\)/);
  });
});

describe("monotonic clock safety across backward wall-clock jumps", () => {
  it("keeps elapsed session time and rest countdown advancing via performance.now() after a backward wall jump", async () => {
    let mono = 10_000;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => mono);
    try {
      await lift();
      await wait(10);
      await tap("Complete set 1");
      expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);

      // Wall clock jumps backwards by 5 minutes (e.g. NTP step or clock change).
      await wait(5);
      expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);

      // 25 real seconds elapse on the monotonic clock while wall clock is still 4m35s behind.
      mono += 25_000;
      clock(5 + 25 / 60);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });

      // Neither timer stalls or shows a negative value!
      expect(elapsed()).toBe("10:25");
      expect(await restLeft()).toBe("1:05");

      // After another 70 real seconds, rest reaches 0:00 (clamped >= 0, never negative) and elapsed continues.
      mono += 70_000;
      clock(5 + 95 / 60);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(elapsed()).toBe("11:35");
      expect(await restLeft()).toBe("0:00");
    } finally {
      perfSpy.mockRestore();
    }
  });
});

describe("unused helper coverage sanity", () => {
  it("openLiveTrainingSession refreshes ended-with-conflict entry directly at client layer", async () => {
    const { session } = await startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE }, opts());
    const setId = crypto.randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Squat", fields: { load: 60, unit: "lb", reps: 5 } });
    await sync();
    await elsewhere(session.id, op({ type: "set_update", setId, baseRev: 1, patch: { reps: 8 } }, at(1)));
    net.signal = "offline";
    await recordTrainingOp(h, session.id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, opts());
    net.signal = "online";
    await sync();
    expect((await held())[0].conflicts).toHaveLength(1);
    expect((await held())[0].session.status).toBe("active");

    clock(20);
    await elsewhere(session.id, op({ type: "finish" }, at(20)));
    await openLiveTrainingSession(h, opts());
    const [after] = await held();
    expect(after.session.status).toBe("finished");
    expect(after.conflicts).toHaveLength(1);
  });
});
