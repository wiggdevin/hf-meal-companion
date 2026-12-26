// @vitest-environment jsdom
/** JADOS 05a resilience: multi-tab wording, cross-device conflict, reconnect refresh, distance choice, monotonic clocks. */
import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { recordTrainingOp, startTrainingSession } from "@/lib/training/sessions-client";
import { createTabId, deviceTagForTab, recordTabActivity } from "@/lib/training/tab-lock";
import { at, button, clock, confirm, db, DIST, EFFORT, elapsed, finishedLift, gone, h, held, lift, live, net, noBtn, onOther, openBehind, openLiftWithSet, openRow, openTrain, opts, pickUp, record, recorded, restLeft, SAVED, seedSession, sees, setUp, signal, sync, tap, tapSession, type, USER_ID, wait, ZONE } from "./_harness";

setUp({ ny: true, quiet: true });

describe("multi-tab notices vs other device", () => {
  const actTab = (id: string, action: "write" | "end" | "start", tab = createTabId()) =>
    recordTabActivity({ userId: USER_ID, sessionId: id, action, tabId: tab });
  it("calls a conflict caused by a sibling tab 'another tab on this device'", async () => {
    const { id, sets: [set] } = await openLiftWithSet(); const tab = createTabId();
    await onOther(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 }, device: deviceTagForTab(tab) }, 1);
    actTab(id, "write", tab);
    await signal("offline"); clock(2); await tap("Complete Set 1 of Squat"); await signal("online");
    await sees("Not saved to your account: a completed set of Squat");
    await sees("Another tab on this device changed the same thing first. Its version is kept.");
    expect(document.body.textContent).not.toContain("Your other device changed the same thing first");
  });
  it("calls an ended session finished by a sibling tab 'in another tab on this device'", async () => {
    await lift(); await sees(SAVED); const { id } = await live(); const tab = createTabId();
    clock(15); await onOther(id, { type: "finish", device: deviceTagForTab(tab) }, 15); actTab(id, "end", tab);
    await wait(16); await sees("Your session was finished in another tab on this device");
    expect(document.body.textContent).not.toContain("on your other device");
  });
  it("calls an active-session block caused by a sibling tab 'in another tab on this device'", async () => {
    const tab = createTabId(); await pickUp("tablet");
    const { session: other } = await startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE }, { ...opts(), tabId: tab });
    await sync(); await pickUp("phone"); actTab(other.id, "start", tab);
    net.signal = "offline"; await openTrain(); await tap("Start lift"); await button("Finish lift"); await signal("online");
    await sees("Waiting for another session to end");
    await sees(/session in another tab on this device is finished or discarded/);
  });
});

describe("cross-device finish or discard during an unresolved local edit conflict", () => {
  it.each([
    ["finish", "Your session was finished on your other device"],
    ["discard", "Your session was ended on your other device"],
  ] as const)("transitions out of live banner when another device %ss during an unresolved conflict", async (type, msg) => {
    const { id, sets: [set] } = await openLiftWithSet();
    await onOther(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }, 1);
    await signal("offline"); clock(2); await tap("Complete Set 1 of Squat"); await signal("online");
    await sees("Not saved to your account: a completed set of Squat"); await button("Finish lift");
    clock(20); await onOther(id, { type }, 20); await wait(21);
    await sees(msg); await sees(/Your unresolved edits from this phone are listed above/);
    await button("Start lift"); noBtn("Finish lift");
    await sees(/Not saved to your account: a completed set of Squat/);
    if (type === "finish") { await tap("See what was recorded"); await button("Correct details"); }
  });
});

describe("finished SessionReview refresh on reconnect", () => {
  it("refreshes edits made elsewhere when a finished review is left open across offline -> online", async () => {
    await finishedLift(30, true); expect(recorded("Effort")).toBe("Unknown");
    const { id } = await live(); await signal("offline");
    await onOther(id, { type: "details", baseRev: 1, patch: { rpe: 8, notes: "Felt strong" } }, 32);
    await signal("online"); await waitFor(() => expect(recorded("Effort")).toBe("8 of 10")); await sees("Felt strong");
  });
  it("fires only one import-link read on a real navigator.onLine false -> true transition", async () => {
    const orig = Object.getOwnPropertyDescriptor(navigator, "onLine"); let onLine = true;
    Object.defineProperty(navigator, "onLine", { get: () => onLine, configurable: true });
    try {
      await finishedLift(30, true); onLine = false; await signal("offline"); net.requests.length = 0;
      onLine = true; await signal("online");
      await waitFor(() => expect(net.requests.some((r) => r.includes("/import-link"))).toBe(true));
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect(net.requests.filter((r) => r.startsWith("GET ") && r.includes("/import-link"))).toHaveLength(1);
    } finally {
      if (orig) Object.defineProperty(navigator, "onLine", orig); else delete (navigator as { onLine?: unknown }).onLine;
    }
  });
});

describe("More, closed and opened again", () => {
  const more = () => tap("More");
  const shown = (label: string) => { const field = screen.getByLabelText(label); return [(field as HTMLInputElement).value, field.closest("[hidden]") === null]; };
  it("keeps a routine that is being typed, and hides it meanwhile", async () => {
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (to, init) => String(to) === "/api/training/routines" ? Response.json({ routines: [] }) : real(to, init)) as typeof fetch);
    await openTrain(); await tap("Routines"); await tap("New routine");
    type("Routine name", "Legs"); type("Exercise 1", "Squat");
    await more(); await waitFor(() => noBtn("Save routine")); expect((screen.getByLabelText("Routine name") as HTMLInputElement).value).toBe("Legs");
    await more(); await button("Save routine"); expect([shown("Routine name"), shown("Exercise 1")]).toEqual([["Legs", true], ["Squat", true]]);
  });
  it("reads the open list of routines again, and keeps showing it meanwhile", async () => {
    const real = globalThis.fetch; let names = ["Legs"]; const id = crypto.randomUUID();
    vi.stubGlobal("fetch", (async (to, init) => String(to) === "/api/training/routines"
      ? Response.json({ routines: names.map((name) => ({ id, rev: 1, name, exercises: ["Squat"] })) }) : real(to, init)) as typeof fetch);
    await openTrain(); await tap("Routines"); await button("Start Legs");
    await more(); names = ["Lower A"]; await more(); await button("Start Legs"); await button("Start Lower A"); noBtn("Start Legs");
  });
  it("keeps a strength program that is not saved yet", async () => {
    await openTrain(); await openRow("Programs"); await tap("Strength program"); await tap("4 days a week");
    await more(); await waitFor(() => noBtn("4 days a week")); await more();
    expect((await button("4 days a week")).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("run and ride distance conflict handling", () => {
  it.each([
    ["run", "Use 4 km", "4 km", 4000], ["ride", "Keep 6 km", "6 km", 6000],
  ] as const)("live %s conflict resolves via %s", async (kind, pick, shown, metres) => {
    const session = await seedSession(kind); await openTrain(); await tap("km"); type(DIST, "4");
    await onOther(session.id, { type: "details", baseRev: 1, patch: { distanceM: 6000 } }, 5);
    await wait(30); await waitFor(async () => expect((await live()).details.distanceM).toBe(6000));
    await tap(`Finish ${kind}`); await confirm("Finish"); await sees(`Two distances were entered for this ${kind}`);
    await button("Keep 6 km"); await button("Use 4 km"); expect(recorded("Distance")).toBe("6 km");
    (await button(pick)).focus(); await tap(pick); await waitFor(() => expect(recorded("Distance")).toBe(shown));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Correct details"));
    await gone(`Two distances were entered for this ${kind}`);
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: metres }]));
  });
  it.each([
    ["lets the person pick 'Use 7 km' at the same rev", undefined, async () => {
      await button("Keep 6 km"); await button("Use 7 km"); expect(recorded("Distance")).toBe("6 km");
      await tap("Use 7 km"); await waitFor(() => expect(recorded("Distance")).toBe("7 km"));
      await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 7000 }]));
    }],
    ["preserves bundled refused effort (9) when keeping 6 km", "9", async () => {
      await tap("Keep 6 km"); await gone("Two distances were entered for this run");
      await sees(/Not saved to your account: a correction to the session's details \(effort 9\)/);
    }],
  ])("finished run conflict: %s", async (_, effort, check) => {
    clock(30);
    const session = await seedSession("run", (s) => [
      { type: "finish", at: at(30).toISOString(), baseRev: s.detailsRev, details: { distanceM: 5000 } },
    ]);
    await openTrain(); await tapSession(/Run.*Mar 10/); await button("Correct details"); await sees(SAVED);
    await signal("offline"); await tap("Correct details"); await tap("km"); type(DIST, "7");
    if (effort) type(EFFORT, effort);
    await tap("Save details"); await waitFor(() => expect(recorded("Distance")).toBe("7 km"));
    clock(35); await onOther(session.id, { type: "details", baseRev: 2, patch: { distanceM: 6000 } }, 35);
    await signal("online"); await sees("Two distances were entered for this run"); await check();
  });
});

it("keeps elapsed session time and rest countdown advancing via performance.now() after a backward wall jump", async () => {
  let mono = 10_000; const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => mono);
  const step = async (addMs: number, min: number) => {
    mono += addMs; clock(min); await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  };
  try {
    await lift(); await wait(10); await tap("Complete set 1");
    expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await wait(5); expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await step(25_000, 5 + 25 / 60); expect([elapsed(), await restLeft()]).toEqual(["10:25", "1:05"]);
    await step(70_000, 5 + 95 / 60); expect([elapsed(), await restLeft()]).toEqual(["11:35", "0:00"]);
  } finally { perfSpy.mockRestore(); }
});

it("openLiveTrainingSession refreshes ended-with-conflict entry directly at client layer", async () => {
  const session = await seedSession("lift"); const setId = crypto.randomUUID();
  await record(session.id, { type: "set_add", setId, exercise: "Squat", fields: { load: 60, unit: "lb", reps: 5 } });
  await sync(); await onOther(session.id, { type: "set_update", setId, baseRev: 1, patch: { reps: 8 } }, 1);
  net.signal = "offline";
  await recordTrainingOp(h, session.id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, opts());
  net.signal = "online"; await sync();
  expect((await held())[0].conflicts).toHaveLength(1); expect((await live()).status).toBe("active");
  clock(20); await onOther(session.id, { type: "finish" }, 20); await openBehind();
  const [after] = await held(); expect([after.session.status, after.conflicts.length]).toEqual(["finished", 1]);
});

it("the program builder says that there are no sessions only once the account has answered", async () => {
  net.signal = "offline"; await openTrain(); await openRow("Programs"); await tap("Help me pick"); await sees("What are you into?"); await gone(/No sessions logged/);
  await signal("online"); await sees("Using: No sessions logged in the last 4 weeks");
});
