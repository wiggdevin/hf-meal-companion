// @vitest-environment jsdom
/** JADOS 05a: slow/failing IDB storage and verify-round regressions. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addLater, addSet, at, button, chooseExercise, clock, confirm, db, DIST, EFFORT, elapsed, FAILED, figures, gone, held, inputVal,
  isDisabled, lift, live, net, noText, onOther, openBehind, openRow, openTrain, patchMeta, record, reopen, restLeft, runForm,
  SAVED, seedRun, seedSession, sees, sets, setUp, signal, spoil, STALE, sync, tap, type, USER_ID, wait,
} from "./_harness";

type Written = { queue: { type: string }[] }[];
const disk = vi.hoisted(() => ({
  write: null as ((entries: { queue: { type: string }[] }[]) => Promise<void> | void) | null,
  fail: null as "read" | "write" | null,
}));
vi.mock("@/lib/sync/idb", async (original) => {
  const real = await original<typeof import("@/lib/sync/idb")>();
  const broken = (what: "read" | "write", key: string) => {
    if (key === "training_sessions" && disk.fail === what) throw new DOMException("no room", "QuotaExceededError");
  };
  const getMeta = (async (on: never, key: string) => { broken("read", key); return real.getMeta(on, key); }) as typeof real.getMeta;
  const putMeta: typeof real.putMeta = async (on, key, value) => {
    broken("write", key); if (key === "training_sessions") await disk.write?.(value as Written);
    return real.putMeta(on, key, value);
  };
  return { ...real, getMeta, putMeta };
});
setUp({ quiet: true });
beforeEach(() => { disk.write = null; disk.fail = null; });
const has = (entries: Written, opType: string) => entries.some((e) => e.queue.some((q) => q.type === opType));
const failing = (opType: string) => {
  disk.write = (entries) => { if (has(entries, opType)) throw new DOMException("no room", "QuotaExceededError"); };
};
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
function holding(opType: string) {
  let open: (stored: boolean) => void = () => undefined;
  const gate = new Promise<boolean>((resolve) => { open = resolve; });
  disk.write = async (entries) => { if (has(entries, opType) && !(await gate)) throw new DOMException("no room", "QuotaExceededError"); };
  const end = (stored: boolean) => async () => { disk.write = null; open(stored); await settled(); };
  return { release: end(true), fail: end(false) };
}
const failTap = async (opType: string, btn: string, check: () => Promise<void> | void) => {
  failing(opType); await tap(btn); await sees(FAILED); await check(); disk.write = null; await tap(btn);
};
const SECOND = 1 / 60;
const HOUR = 60;

/** A field of the open correction row, not the next-set console above it. */
const correcting = (label: string) =>
  within(screen.getByRole("button", { name: "Correct Set 1 of Squat" }).closest("li")!).getByLabelText(label);

describe("slow and failing storage", () => {
  beforeEach(() => { net.signal = "offline"; });
  it.each([
    ["two taps at once are one set, however long the first write takes", false, "set_add", "Complete set 1",
      async (b: HTMLElement) => { fireEvent.click(b); fireEvent.click(b); await settled(); clock(5 * SECOND); },
      async () => { await button("Complete set 2"); expect(await sets()).toHaveLength(1); }],
    ["a tap that comes more than a second later, while the first is still being stored, adds no second set", false, "set_add", "Complete set 1",
      async (b: HTMLElement) => { fireEvent.click(b); await settled(); clock(1.5 * SECOND); fireEvent.click(b); clock(8 * SECOND); },
      async () => { await button("Complete set 2"); expect((await sets()).map((s) => s.doneAt)).toEqual([at(0).toISOString()]); }],
    ["two taps at once on a set added for later complete it once", true, "set_complete", "Complete Set 1 of Squat",
      async (b: HTMLElement) => { fireEvent.click(b); fireEvent.click(b); clock(5 * SECOND); },
      async () => {
        await gone("Not done"); expect(screen.queryByRole("alert")).toBeNull();
        expect((await live()).history.filter((e) => e.op.type === "set_complete")).toHaveLength(1);
      }],
  ])("%s", async (_, later, opType, label, actFn, check) => {
    await lift(); if (later) await addLater("60", "5", false); else await figures("60", "5");
    const btn = await button(label); const write = holding(opType);
    await actFn(btn); await write.release(); await check();
  });
  describe("one set is stored at a time", () => {
    let legs = "";
    const begin = async () => {
      ({ id: legs } = await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: "Legs" } },
        { type: "set_add" as const, setId: crypto.randomUUID(), exercise: "Squat" }]));
      await openTrain(); await button("Complete set 1"); await figures("60", "5"); const write = holding("set_complete");
      await tap("Complete set 1"); await settled(); clock(1.5 * SECOND); return write;
    };
    const busy = async (name: string) => (await button(name)).getAttribute("aria-busy");
    it("both buttons say so and take nothing until then; the next set is recorded after", async () => {
      const write = await begin(); expect([await busy("Complete set 1"), await busy("Add for later")]).toEqual(["true", "true"]);
      type("Reps", "4"); await tap("Complete set 1"); await tap("Add for later"); await write.release();
      expect(await busy("Complete set 2")).toBeNull(); expect(inputVal("Reps")).toBe("4"); expect(await sets()).toHaveLength(1);
      clock(4 * SECOND); await tap("Complete set 2"); await button("Complete set 3"); expect(screen.queryByRole("alert")).toBeNull();
      expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[5, true], [4, true]]);
    });
    it("one that could not be stored comes back as it was typed, says so, and the next tap records it", async () => {
      const write = await begin(); type("Reps", "4"); await tap("Complete set 1"); await write.fail();
      await sees(FAILED); noText(/recorded/); expect([inputVal("Weight"), inputVal("Reps")]).toEqual(["60", "5"]);
      expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[null, false]]);
      await tap("Complete set 1"); await button("Complete set 2"); noText(FAILED);
      expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[5, true]]);
    });
    it("a waiting set can't be completed meanwhile, so its success never hides that the other failed", async () => {
      await lift(); await addLater("60", "5", false); clock(2 * SECOND); await figures("60", "6"); const write = holding("set_add");
      await tap("Complete set 2"); await settled(); expect(await busy("Complete Set 1 of Squat")).toBe("true");
      await tap("Complete Set 1 of Squat"); await write.fail(); await sees(FAILED); noText(/recorded/);
      expect(inputVal("Reps")).toBe("6"); expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[5, false]]);
      await tap("Complete Set 1 of Squat"); await sees(/^Set recorded/); noText(FAILED);
    });
    it("a failed set is not carried over to another exercise", async () => {
      const write = await begin(); expect(await busy("Switch or add exercise")).toBe("true");
      await tap("Switch or add exercise"); await write.fail(); await sees(FAILED); expect(inputVal("Reps")).toBe("5");
      await tap("Complete set 1"); await button("Complete set 2");
      expect((await sets()).map((s) => [s.exercise, s.reps, s.done])).toEqual([["Squat", 5, true]]);
    });
    it.each([["confirmed while it is being stored", true], ["still asking when it fails", false]])(
      "a lift is not finished over a set that could not be stored: %s", async (_, confirmed) => {
        const write = await begin(); await tap("Finish lift"); if (confirmed) await confirm("Finish");
        await write.fail(); await sees(FAILED); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect((await live()).status).toBe("active"); expect(inputVal("Reps")).toBe("5");
        await tap("Complete set 1"); await button("Complete set 2"); await tap("Finish lift"); await confirm("Finish"); await button("Correct details");
        expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[5, true]]);
      });
    it("a finish confirmed while a set is being stored waits for it and keeps it", async () => {
      const write = await begin(); await tap("Finish lift"); await confirm("Finish"); await write.release();
      await button("Correct details"); expect((await live()).status).toBe("finished");
      expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[5, true]]);
    });
    it("a lift is not finished over a correction that could not be stored", async () => {
      await lift(); await addLater("60", "5", false); await tap("Correct Set 1 of Squat");
      fireEvent.change(correcting("Reps"), { target: { value: "8" } }); const write = holding("set_update");
      await tap("Save set"); await settled(); await tap("Finish lift"); await confirm("Finish"); await write.fail();
      await sees(FAILED); expect((await live()).status).toBe("active"); expect((correcting("Reps") as HTMLInputElement).value).toBe("8");
    });
    it("a finish ends at its tap, not when the set before it was at last stored", async () => {
      const write = await begin(); await wait(6); await tap("Finish lift"); await confirm("Finish"); await wait(10); await write.release();
      await button("Correct details"); expect((await live()).endedAt).toBe(at(6).toISOString());
      expect((await live()).history.at(-1)?.op).not.toHaveProperty("endGiven");
    });
    it.each([["Finish lift", "finished"], ["Pause", "paused"]])(
      "%s, tapped before a set of another tab that is stored first, comes after that set", async (name, status) => {
        const write = await begin(); await wait(6); await tap(name); if (name !== "Pause") await confirm("Finish"); await wait(7);
        const setId = crypto.randomUUID();
        const other = record(legs, { type: "set_add", setId, exercise: "Row", fields: { reps: 9 } })
          .then(() => record(legs, { type: "set_complete", setId, baseRev: 1 }));
        await write.release(); await act(async () => { await other; }); await button(name === "Pause" ? "Resume" : "Correct details");
        const s = await live(); expect(s.status).toBe(status); expect(s.sets.find((x) => x.id === setId)?.doneAt).toBe(at(7).toISOString());
        expect(s.endedAt ?? s.pauses[0]?.startedAt).toBe(at(7).toISOString());
      });
    it("a correction tapped while the lift is being paused stays as typed, with the reason, and is saved after resuming", async () => {
      await lift(); await addLater("60", "5", false); await tap("Correct Set 1 of Squat"); fireEvent.change(correcting("Reps"), { target: { value: "8" } });
      const write = holding("pause"); await tap("Pause"); await settled(); await tap("Save set"); await sees(/^Not saved/); await write.release();
      await button("Resume"); await sees(/^Not saved/); expect((correcting("Reps") as HTMLInputElement).value).toBe("8");
      await wait(2); await tap("Resume"); await button("Pause"); await tap("Save set"); await waitFor(async () => expect((await sets())[0].reps).toBe(8));
      await waitFor(() => { noText(/^Not saved/); expect(screen.queryByRole("button", { name: "Save set" })).toBeNull(); });
    });
    it("a correction still being typed is there after a pause", async () => {
      await lift(); await addSet(); await tap("Correct Set 1 of Squat"); fireEvent.change(correcting("Reps"), { target: { value: "8" } });
      await wait(2); await tap("Pause"); await button("Resume"); await wait(3); await tap("Resume"); await button("Pause");
      expect((correcting("Reps") as HTMLInputElement).value).toBe("8"); await tap("Save set"); await waitFor(async () => expect((await sets())[0].reps).toBe(8));
    });
    it("a correction being stored takes no typing, no second tap and no closing, and takes them again if it fails", async () => {
      await lift(); await addLater("60", "5", false); await tap("Correct Set 1 of Squat"); fireEvent.change(correcting("Reps"), { target: { value: "8" } });
      const held = () => correcting("Reps").closest("fieldset")?.disabled; const write = holding("set_update"); await tap("Save set"); await settled();
      expect(held()).toBe(true); await tap("Save set"); await tap("Correct Set 1 of Squat"); expect(held()).toBe(true); await write.fail(); await sees(FAILED);
      expect(held()).toBe(false); fireEvent.change(correcting("Reps"), { target: { value: "9" } }); await tap("Save set");
      await waitFor(async () => expect((await sets())[0].reps).toBe(9));
    });
    it("a pause waits for a correction, starts at its tap, and is not made over one that could not be stored", async () => {
      await lift(); await addLater("60", "5", false); await tap("Correct Set 1 of Squat");
      const save = async () => {
        fireEvent.change(correcting("Reps"), { target: { value: "8" } }); const write = holding("set_update");
        await tap("Save set"); await settled(); await tap("Pause"); expect(await busy("Pause")).toBe("true"); return write;
      };
      await (await save()).fail(); await sees(FAILED); await sees(/^Not paused/); expect((await live()).status).toBe("active");
      expect((correcting("Reps") as HTMLInputElement).value).toBe("8");
      await wait(3); const write = await save(); await wait(5); await write.release(); await button("Resume");
      expect((await live()).pauses).toEqual([{ startedAt: at(3).toISOString(), endedAt: null }]); expect((await sets())[0].reps).toBe(8);
    });
    it("while the lift is being finished the question stays, and no other tap is taken and lost", async () => {
      await lift(); await figures("60", "5"); await wait(2); await tap("Finish lift"); const write = holding("finish"); await confirm("Finish");
      await settled(); const dialog = screen.getByRole("dialog"); const keep = within(dialog).getByRole("button", { name: "Keep going" });
      expect(keep.getAttribute("aria-busy")).toBe("true"); fireEvent.click(keep); expect(screen.getByRole("dialog")).toBe(dialog);
      await tap("Complete set 1"); await sees(/^Not saved/); expect([inputVal("Weight"), inputVal("Reps")]).toEqual(["60", "5"]);
      await write.fail(); await sees(FAILED); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect((await live()).status).toBe("active"); await tap("Complete set 1"); await button("Complete set 2");
    });
    it("the finish question counts a set once it is stored, and says it is saving until then", async () => {
      const write = await begin(); await tap("Finish lift"); await sees(/^Saving your last change/); noText(/sets are done/);
      await write.release(); await sees(/^1 set is done/); noText(/^Saving your last change/);
    });
    it("Skip rest, tapped before the 30 seconds more are stored, still ends the rest", async () => {
      await lift(); await tap("Complete set 1"); await restLeft(); const write = holding("rest_start");
      await tap("+30 s, add 30 seconds of rest"); await tap("Skip rest"); await write.release();
      await waitFor(() => expect(screen.queryByRole("button", { name: "Skip rest" })).toBeNull()); expect((await live()).rest).toBeNull();
    });
    it.each(["corrects its side", "removes it"])("a second tap adds nothing when another tab %s meanwhile", async (what) => {
      const write = await begin(); type("Reps", "4"); await tap("Complete set 1"); await write.release();
      const { id, sets: [{ id: setId, rev: baseRev }] } = await live();
      await record(id, what === "removes it" ? { type: "set_remove", setId, baseRev } : { type: "set_update", setId, baseRev, patch: { side: "left" } });
      await settled(); expect((await sets()).filter((s) => !s.removedAt).map((s) => s.reps)).toEqual(what === "removes it" ? [] : [5]);
    });
  });
  it.each([
    ["figures typed while the last set is being stored are kept, on the screen and after a restart",
      async () => { await figures("60", "5"); }, async () => { type("Reps", "8"); },
      async () => {
        await button("Complete set 2"); expect([inputVal("Weight"), inputVal("Reps")]).toEqual(["60", "8"]);
        await reopen(); await button("Complete set 2"); expect([inputVal("Weight"), inputVal("Reps")]).toEqual(["60", "8"]);
      }],
    ["the exercise on screen stays until its set is stored, then the next one opens",
      async () => undefined, () => tap("Switch or add exercise"),
      async () => {
        await button("Complete set 2"); expect(screen.queryByLabelText("Exercise")).toBeNull();
        await tap("Switch or add exercise"); expect(screen.queryByLabelText("Exercise")).not.toBeNull();
      }],
  ])("%s", async (_, prep, mid, check) => {
    await lift(); await prep(); const write = holding("set_complete");
    await tap("Complete set 1"); await settled(); await mid(); await write.release(); await check();
  });
  it("figures typed while the left side is being stored are for the right side, and a side picked by hand meanwhile stays", async () => {
    await lift("Split squat"); type("Reps", "8"); let write = holding("set_complete");
    await tap("Complete set 1, left"); await settled(); type("Reps", "7"); await write.release();
    await button("Complete set 1, right"); expect(inputVal("Reps")).toBe("7"); clock(1); await tap("Complete set 1, right"); await button("Complete set 2, left");
    clock(2); await tap("Bodyweight, sides and rest"); write = holding("set_complete"); await tap("Complete set 2, left"); await settled(); await tap("Both"); await write.release();
    await button("Complete set 1"); expect((await sets()).map((s) => [s.side, s.reps])).toEqual([["left", 8], ["right", 7], ["left", 7]]);
  });
  it.each([
    ["leaves nothing of a completed set when write fails, and the next tap records it whole",
      async () => { await lift(); await figures("60", "5"); }, "set_complete", "Complete set 1",
      async () => expect([await sets(), inputVal("Reps")]).toEqual([[], "5"]),
      async () => {
        await button("Complete set 2"); expect(await sets()).toMatchObject([{ load: 60, reps: 5, done: true }]);
        expect(await restLeft()).toBe("1:30");
      }],
    ["leaves nothing of a logged run when write fails, and what was typed stays",
      async () => { await runForm(); type("Minutes", "30"); }, "finish", "Save run",
      async () => expect([await held(), inputVal("Minutes")]).toEqual([[], "30"]),
      async () => { await tap("Done"); await openRow("History"); await sees("Not sent yet"); expect((await held()).map((e) => e.session.status)).toEqual(["finished"]); }],
    ["is not announced as a recorded set when write fails",
      async () => { await lift(); await tap("Add for later"); await button("Complete Set 1 of Squat"); },
      "set_complete", "Complete Set 1 of Squat", () => noText(/^Set recorded/), () => sees(/^Set recorded/)],
    ["Skip rest says that it did not work",
      async () => { await lift(); await tap("Complete set 1"); await restLeft(); },
      "rest_clear", "Skip rest", async () => expect(await restLeft()).toBe("1:30"), () => gone(FAILED)],
    ["+30 s, add 30 seconds of rest says that it did not work",
      async () => { await lift(); await tap("Complete set 1"); await restLeft(); },
      "rest_start", "+30 s, add 30 seconds of rest", async () => expect(await restLeft()).toBe("1:30"), () => gone(FAILED)],
  ])("%s", async (_, prep, opType, label, onFail, onOk) => {
    await prep(); await failTap(opType, label, onFail); await onOk();
  });
  it("is not announced as a pause or a resume when write fails", async () => {
    await lift(); await failTap("pause", "Pause", () => noText("Paused.")); await sees("Paused."); clock(1);
    failing("resume"); await tap("Resume"); await sees(FAILED); noText("Resumed.");
  });
  it("the state of the disk is the test's own: the real storage still answers", async () => {
    await lift(); await waitFor(async () => expect(await held()).toHaveLength(1));
  });
});

describe("verify-round regressions", () => {
  it.each([["Finish lift", "Finish this lift?"], ["Discard lift", "Discard this lift?"]])(
    "%s: the sheet is in no card, which would keep it under the cards after it", async (name, title) => {
      await lift(); await tap(name);
      expect((await screen.findByRole("dialog", { name: title })).closest(".shell, .surface")).toBeNull();
    });
  it("a run left open for more than a day is not finished while its distance can't be read", async () => {
    await seedRun(); clock(25 * HOUR); await openTrain(); await tap("km");
    type("Time it ended", "14:00"); type(DIST, "six"); expect(await isDisabled("Finish at this time")).toBe(true);
    type(DIST, "7"); await tap("Finish at this time");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 7000 }]));
  });
  it("what goes with the end of a long ride takes no typing while it is stored, and comes back if that fails", async () => {
    await seedSession("ride"); clock(25 * HOUR); await openTrain(); await tap("km"); type("Time it ended", "14:00"); type(DIST, "7");
    const fields = () => ["Day it ended", "Time it ended", DIST, EFFORT].map((l) => screen.getByLabelText(l).closest("fieldset")?.disabled);
    expect(fields()).toEqual([false, false, false, false]); const write = holding("finish"); await tap("Finish at this time"); await settled();
    expect(fields()).toEqual([true, true, true, true]); await write.fail(); await sees(FAILED);
    expect(fields()).toEqual([false, false, false, false]); expect(inputVal(DIST)).toBe("7");
  });
  it("a lift left open ends at the time given, also when another device had a pause in it", async () => {
    await lift(); await sees(SAVED); const { id } = await live();
    await signal("offline"); clock(2 * HOUR); await onOther(id, { type: "pause" }, 2 * HOUR);
    clock(4 * HOUR); await onOther(id, { type: "resume" }, 4 * HOUR);
    clock(25 * HOUR); await record(id, { type: "pause" }); await reopen();
    const { startedAt, tz } = await live(); const end = new Date(Date.parse(startedAt) + HOUR * 60_000);
    type("Time it ended", end.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }));
    await tap("Finish at this time"); await waitFor(async () => expect((await live()).status).toBe("finished"));
    await signal("online");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ start_time: startedAt, end_time: end.toISOString() }]));
  });
  it.each([
    ["an open correction at the same rev does not put the old figures back",
      async () => { await gone("Save set"); await tap("Correct Set 1 of Squat"); await button("Save set"); },
      async () => {
        fireEvent.change(correcting("Weight"), { target: { value: "70" } });
        await tap("Save set"); await sees(STALE); expect((await live()).sets).toMatchObject([{ load: 60, reps: 9 }]);
      }],
    ["completing the row at the same rev never completes figures it did not show", async () => undefined, async () => {
      await tap("Complete Set 1 of Squat"); await sees(STALE);
      expect((await live()).sets).toMatchObject([{ reps: 9, done: false }]);
    }],
  ])("%s", async (_, then, check) => {
    await lift(); await addLater("60", "5", false);
    await waitFor(() => expect(db.sessions(USER_ID)[0].sets).toHaveLength(1));
    await sees(SAVED); const { id, sets: [set] } = await live();
    net.signal = "offline"; await tap("Correct Set 1 of Squat");
    fireEvent.change(correcting("Reps"), { target: { value: "6" } });
    await tap("Save set"); await sees("60 lb, 6 reps"); await then();
    await act(async () => { await sync(); await live(); });
    await onOther(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } });
    net.signal = "online"; await sync(); await openBehind();
    expect((await live()).sets).toMatchObject([{ reps: 9, rev: 2 }]); await check();
  });
  it.each([
    ["once the clock has caught up, a start corrected elsewhere shows as less time again", async () => {
      await wait(10); await wait(5); expect(elapsed()).toBe("10:00"); await wait(12);
      await onOther((await live()).id, { type: "details", baseRev: 1, patch: { startedAt: at(4).toISOString() } }, 12);
      await wait(12); await waitFor(() => expect(elapsed()).toBe("8:00"));
    }],
    ["a discard the account took, with no room here to clear the copy, is not called a missing connection", async () => {
      spoil(); await openBehind(); await reopen(); await tap("Discard this session");
      disk.fail = "write"; await confirm("Discard");
      await sees(/It is discarded in your account, but this phone could not remove its copy/);
    }],
    ["a refused correction stored without its figures still shows", async () => {
      await patchMeta(() => ({ conflicts: [{ code: "stale", op: { type: "details", opId: "1" } }] }));
      await reopen(); await sees("Not saved to your account: a correction to the session's details");
    }],
  ])("%s", async (_, run) => { await lift(); await sees(SAVED); await run(); });
  it("the number first shown, typed in the other unit, is a new distance", async () => {
    await seedRun(); await openTrain(); await tap("km"); type(DIST, "7"); await tap("mi"); type(DIST, "6");
    expect(inputVal(DIST)).toBe("6");
  });
  it("what waited is sent once the storage can be read again", async () => {
    await signal("offline"); await lift(); disk.fail = "read"; net.signal = "online"; net.requests.length = 0;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await sees("This phone's storage can't be read"); disk.fail = null;
    await tap("Try again"); await sees(SAVED); expect(db.sessions(USER_ID)).toHaveLength(1);
  });
  it("the keyboard goes to the fields of the next set, and to the name of the next exercise", async () => {
    await openTrain(); await tap("Start lift"); await chooseExercise("Squat");
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Next: set 1"));
    await tap("Switch or add exercise"); await waitFor(() => expect(document.activeElement?.id).toBe("exercise-name"));
  });
});
