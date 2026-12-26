// @vitest-environment jsdom
/** What the Train page says when a start finds a session already in progress. Synthetic data only. */
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { startTrainingSession } from "@/lib/training/sessions-client";
import { createTabId } from "@/lib/training/tab-lock";
import { button, clock, confirm, gone, h, held, openRow, openTrain, opts, sees, setUp, tap, ZONE } from "./_harness";

setUp({ ny: true, quiet: true });

describe("a start that finds a session in the way", () => {
  const IN_WAY = /(Another|A) session is in progress/;
  const finishRide = async () => {
    clock(20); await tap("Finish ride"); await confirm("Finish"); await button("Correct details"); await tap("Close"); await button("Start ride");
  };
  it("says nothing about it once that session has ended, after two quick taps", async () => {
    await openTrain(); const start = await button("Start ride");
    fireEvent.click(start); fireEvent.click(start); await button("Finish ride"); expect(await held()).toHaveLength(1);
    await finishRide(); await gone(IN_WAY);
  });
  it("says nothing about it either when another tab had started it", async () => {
    await openTrain(); const start = await button("Start lift");
    await startTrainingSession(h, { kind: "ride", origin: "web", tz: ZONE }, { ...opts(), tabId: createTabId() });
    fireEvent.click(start); await finishRide(); await gone(IN_WAY);
  });
  it("says nothing about it under Strength program either", async () => {
    await openTrain(); await openRow("Programs"); await tap("Strength program"); await tap("Preview plan"); await tap("Save to this device");
    const start = (await screen.findAllByRole("button", { name: /^Start / })).find((b) => b.closest(".disclosure"))!;
    await startTrainingSession(h, { kind: "ride", origin: "web", tz: ZONE }, { ...opts(), tabId: createTabId() });
    fireEvent.click(start); await finishRide(); await gone(IN_WAY);
  });
  it("still says that a start failed when nothing is in the way", async () => {
    await openTrain(); const start = await button("Start lift");
    const failing = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => { throw new Error("storage failed"); });
    fireEvent.click(start); await sees(/That didn't work|storage/); failing.mockRestore();
  });
});
