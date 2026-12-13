// @vitest-environment jsdom
/**
 * JADOS 05a: a phone whose storage is slow, or refuses a write. `disk.write` sees every write of the
 * training sessions before the real one: it can hold it back or fail it. Synthetic data only.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { at } from "@/tests/fixtures/jados-health/training";
import { clock, held, net } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, figures, gone, lift, openTrain, reopen, restLeft, sees, setUpScreen, tap, type,
} from "@/tests/fixtures/jados-health/training-screen";

type Written = { queue: { type: string }[] }[];
const disk = vi.hoisted(() => ({ write: null as ((entries: { queue: { type: string }[] }[]) => Promise<void> | void) | null }));
vi.mock("@/lib/sync/idb", async (original) => {
  const real = await original<typeof import("@/lib/sync/idb")>();
  const putMeta: typeof real.putMeta = async (h, key, value) => {
    if (key === "training_sessions") await disk.write?.(value as Written);
    return real.putMeta(h, key, value);
  };
  return { ...real, putMeta };
});

setUpScreen();
beforeEach(() => { disk.write = null; net.signal = "offline"; });

const has = (entries: Written, op: string) => entries.some((e) => e.queue.some((q) => q.type === op));
/** Every write with such an operation in it fails, until the disk is mended. */
const failing = (op: string) => {
  disk.write = (entries) => { if (has(entries, op)) throw new DOMException("no room", "QuotaExceededError"); };
};
/** Holds back the first write with such an operation in it. */
function holding(op: string): { release: () => Promise<void> } {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  disk.write = async (entries) => { if (has(entries, op)) await gate; };
  return { release: async () => { disk.write = null; open(); await settled(); } };
}
/** Everything the screen had under way is done: real time passes, only the date stands still. */
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
const SECOND = 1 / 60;
const sets = async () => (await held())[0].session.sets;
const FAILED = "That didn't work. Nothing was changed. Try again.";
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe("slow storage", () => {
  it("two taps at once are one set, however long the first write takes", async () => {
    await lift();
    await figures("60", "5");
    const complete = await button("Complete set 1");
    const write = holding("set_add");
    fireEvent.click(complete);
    fireEvent.click(complete);
    await settled();
    clock(5 * SECOND);
    await write.release();
    await button("Complete set 2");
    expect(await sets()).toHaveLength(1);
  });

  it("two sets more than a second apart both count, each at the time of its own tap", async () => {
    await lift();
    await figures("60", "5");
    const complete = await button("Complete set 1");
    const write = holding("set_add");
    fireEvent.click(complete);
    await settled();
    clock(1.5 * SECOND);
    fireEvent.click(complete);
    clock(8 * SECOND);
    await write.release();
    await button("Complete set 3");
    const times = [at(0).toISOString(), at(1.5 * SECOND).toISOString()];
    expect((await sets()).map((s) => s.addedAt)).toEqual(times);
    expect((await sets()).map((s) => s.doneAt)).toEqual(times);
  });

  it("two taps at once on a set added for later complete it once", async () => {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    const complete = await button("Complete Set 1 of Squat");
    const write = holding("set_complete");
    fireEvent.click(complete);
    fireEvent.click(complete);
    clock(5 * SECOND);
    await write.release();
    await gone("Not done");
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await held())[0].session.history.filter((e) => e.op.type === "set_complete")).toHaveLength(1);
  });

  it("figures typed while the last set is being stored are kept, on the screen and after a restart", async () => {
    await lift();
    await figures("60", "5");
    const write = holding("set_complete");
    await tap("Complete set 1");
    await settled();
    type("Reps", "8");
    await write.release();
    await button("Complete set 2");
    expect([value("Weight"), value("Reps")]).toEqual(["60", "8"]);
    await reopen();
    await button("Complete set 2");
    expect([value("Weight"), value("Reps")]).toEqual(["60", "8"]);
  });

  it("the next exercise, opened while the last set is being stored, stays open", async () => {
    await lift();
    const write = holding("set_complete");
    await tap("Complete set 1");
    await settled();
    await tap("Next exercise");
    await write.release();
    expect(screen.queryByRole("button", { name: "Use this exercise" })).not.toBeNull();
  });
});

describe("a write that fails", () => {
  it("leaves nothing of a completed set, and the next tap records it whole", async () => {
    await lift();
    await figures("60", "5");
    failing("set_complete");
    await tap("Complete set 1");
    await sees(FAILED);
    expect(await sets()).toEqual([]);
    expect(value("Reps")).toBe("5");
    disk.write = null;
    await tap("Complete set 1"); // at once: a tap that was not stored is not the first of two
    await button("Complete set 2");
    expect(await sets()).toMatchObject([{ load: 60, reps: 5, done: true }]);
    expect(await restLeft()).toBe("1:30");
  });

  it("leaves nothing of a logged run, and what was typed stays", async () => {
    await openTrain();
    await tap("Log run");
    await button("Save run");
    type("Minutes", "30");
    failing("finish");
    await tap("Save run");
    await sees(FAILED);
    expect(await held()).toEqual([]);
    expect(value("Minutes")).toBe("30");
    disk.write = null;
    await tap("Save run");
    await sees("Not sent yet");
    expect((await held()).map((e) => e.session.status)).toEqual(["finished"]);
  });

  it("is not announced as a recorded set", async () => {
    await lift();
    await tap("Add it for later");
    await button("Complete Set 1 of Squat");
    failing("set_complete");
    await tap("Complete Set 1 of Squat");
    await sees(FAILED);
    expect(screen.queryByText(/^Set recorded/)).toBeNull();
    disk.write = null;
    await tap("Complete Set 1 of Squat");
    await sees(/^Set recorded/);
  });

  it("is not announced as a pause or a resume", async () => {
    await lift();
    failing("pause");
    await tap("Pause");
    await sees(FAILED);
    expect(screen.queryByText("Paused.")).toBeNull();
    disk.write = null;
    await tap("Pause");
    await sees("Paused.");
    clock(1);
    failing("resume");
    await tap("Resume");
    await sees(FAILED);
    expect(screen.queryByText("Resumed.")).toBeNull();
  });

  it.each([["Skip rest", "rest_clear"], ["+30 s, add 30 seconds of rest", "rest_start"]])("%s says that it did not work", async (name, op) => {
    await lift();
    await tap("Complete set 1");
    await restLeft();
    failing(op);
    await tap(name);
    await sees(FAILED);
    expect(await restLeft()).toBe("1:30");
    disk.write = null;
    await tap(name);
    await gone(FAILED);
  });
});

it("the state of the disk is the test's own: the real storage still answers", async () => {
  await lift();
  await waitFor(async () => expect(await held()).toHaveLength(1));
});
