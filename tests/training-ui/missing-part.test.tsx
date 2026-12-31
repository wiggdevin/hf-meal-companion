// @vitest-environment jsdom
/** JADOS 05a: sessions-client, and what changes a workout, load on demand and can be missing offline. Synthetic data only. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TrainingArea from "@/components/training/TrainingArea";
import { markAccountReady } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { todayIso } from "@/lib/settings/date";
import { weekdayIndex } from "@/lib/today/calendar";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { resetTestAccount } from "@/tests/helpers/account";

const chunk = vi.hoisted(() => ({ missing: true, asked: 0, editor: false }));
vi.mock("@/components/training/week/EditWorkout", async (original) => { if (!chunk.editor) throw new Error("Failed to load chunk"); return original(); });
vi.mock("@/lib/training/sessions-client", () => {
  chunk.asked += 1;
  if (chunk.missing) throw new Error("Failed to load chunk");
  return {
    localTrainingSessions: async () => [],
    drainTrainingSessions: async () => undefined,
    openLiveTrainingSession: async () => ({ live: null, unreadable: null, recent: [] }),
  };
});
afterEach(cleanup);

it("says what is missing, not that the storage is broken, and goes on as soon as it can be fetched", async () => {
  markAccountReady(await resetTestAccount()); render(<TrainingArea />);
  const missing = "This screen isn't on your phone yet";
  expect(await screen.findByText(missing)).toBeTruthy();
  expect(screen.queryByText("This phone's storage can't be read")).toBeNull();
  expect(screen.queryByRole("button", { name: "Start this program" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(missing)).toBeTruthy();
  chunk.missing = false;
  await act(async () => { window.dispatchEvent(new Event("online")); });
  // The whole training screen is loaded here for the first time, which takes a busy machine more than the usual second.
  expect(await screen.findByRole("button", { name: "Start this program" }, { timeout: 4000 })).toBeTruthy();
  expect(screen.queryByText(missing)).toBeNull();
  expect(chunk.asked).toBeGreaterThan(1);
});
it("keeps the week when the part that changes a workout cannot be fetched, and opens it once it can", async () => {
  chunk.missing = false; const h = await resetTestAccount(), today = weekdayIndex(todayIso());
  writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: todayIso(), days: 2, weekdays: [today, (today + 2) % 7].sort((a, b) => a - b) })));
  markAccountReady(h); render(<TrainingArea />); const change = await screen.findByRole("button", { name: "Change workout" }, { timeout: 4000 });
  fireEvent.click(change); expect((await screen.findByRole("alert")).textContent).toBe("This part is not on your phone yet. Connect once and try again.");
  expect(change.getAttribute("aria-expanded")).toBe("false"); expect(screen.getByRole("region", { name: "Your week" })).toBeTruthy();
  chunk.editor = true; fireEvent.click(change); expect(await screen.findByRole("button", { name: "Add an exercise" })).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
});
