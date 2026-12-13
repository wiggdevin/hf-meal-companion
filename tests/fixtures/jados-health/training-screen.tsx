/**
 * The training screen on the two devices of `training-devices.ts`: the real components on the real
 * client, storage and route handlers. `fetch` is the devices' own network. Call `setUpScreen()` once
 * per file, after the jsdom comment on the first line of it.
 */
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect } from "vitest";
import TrainingArea from "@/components/training/TrainingArea";
import { markAccountReady } from "@/lib/device/account";
import { clock, h, net, opts, pickUp, routes, setUpDevices } from "@/tests/fixtures/jados-health/training-devices";

/** Paths the screen asked for that no test answers: a screen that starts to call something new fails here. */
export const strays: string[] = [];

async function fetchOfDevice(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input);
  if (path.startsWith("/api/training/sessions")) return opts().fetchImpl(input, init);
  if (path.startsWith("/api/training/prior")) {
    if (net.signal === "offline") throw new TypeError("Failed to fetch");
    return routes.getPrior(new Request(`http://app.test${path}`, { headers: init?.headers }));
  }
  strays.push(path);
  throw new TypeError("Failed to fetch");
}

export function setUpScreen(): void {
  setUpDevices();
  configure({ asyncUtilTimeout: 5000 });
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    localStorage.clear();
    strays.length = 0;
    globalThis.fetch = fetchOfDevice as typeof fetch;
  });
  afterEach(() => {
    cleanup();
    globalThis.fetch = realFetch;
    expect(strays).toEqual([]);
  });
}

export async function openTrain(): Promise<void> {
  markAccountReady(h); // the app does this once the account's own data is loaded
  render(createElement(TrainingArea));
  await screen.findByRole("region", { name: "Training sessions" });
}
/** The app is closed and opened again: nothing is left but what the device stored. */
export async function reopen(device: "phone" | "tablet" = "phone", userId?: string): Promise<void> {
  cleanup();
  await pickUp(device, userId);
  await openTrain();
}
/** Time passes and the running clocks tick once. */
export async function wait(minutes: number): Promise<void> {
  clock(minutes);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
}
export async function signal(next: typeof net.signal): Promise<void> {
  net.signal = next;
  await act(async () => { window.dispatchEvent(new Event(next === "offline" ? "offline" : "online")); });
}

export const button = (name: string | RegExp) => screen.findByRole("button", { name });
export const tap = async (name: string | RegExp) => { fireEvent.click(await button(name)); };
export const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Taps the confirm button of the question that is open. */
export const confirm = async (name: string) => {
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
};
export const sees = (text: string | RegExp) => screen.findByText(text);
export const gone = (text: string | RegExp) => waitFor(() => expect(screen.queryByText(text)).toBeNull());
export const chooseExercise = async (name: string) => {
  fireEvent.change(await screen.findByLabelText("Exercise"), { target: { value: name } });
  await tap("Use this exercise");
};
/** Starts a lift with one exercise, ready for its first set. */
export async function lift(exercise = "Squat"): Promise<void> {
  await openTrain();
  await tap("Start lift");
  await chooseExercise(exercise);
}
export async function figures(weight: string, reps: string): Promise<void> {
  type("Weight", weight);
  type("Reps", reps);
}
/** The big clocks: what they read right now. */
export const restLeft = async () => (await screen.findByRole("timer", { name: "Rest left" })).textContent;
export const elapsed = () => screen.getAllByRole("timer").find((t) => !t.getAttribute("aria-label"))?.textContent;
