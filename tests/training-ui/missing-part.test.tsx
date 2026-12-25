// @vitest-environment jsdom
/** JADOS 05a: sessions-client loads on demand and can be missing offline. Synthetic data only. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TrainingArea from "@/components/training/TrainingArea";
import { markAccountReady } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";

const chunk = vi.hoisted(() => ({ missing: true, asked: 0 }));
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
