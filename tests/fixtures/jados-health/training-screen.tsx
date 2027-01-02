/** TrainingArea test harness over `training-devices.ts`; call `setUpScreen()` after jsdom pragma. */
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect } from "vitest";
import TrainingArea from "@/components/training/TrainingArea";
import { markAccountReady } from "@/lib/device/account";
import type { CoachAction, CoachFeed } from "@/lib/training/coach-notes";
import { clock, h, net, opts, pickUp, routes, setUpDevices } from "@/tests/fixtures/jados-health/training-devices";
export const strays: string[] = [];
const nobody = (): CoachFeed => ({ clients: [], coaches: [], notes: [] });
/** jsdom has no modal dialogs: these open and close one the way a browser does. */
export function nativeDialogs(): void {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; this.dataset.modal = "true"; };
  HTMLDialogElement.prototype.close = function () { if (this.open) { this.open = false; this.dispatchEvent(new Event("close")); } };
}
/** The coach endpoint: a feed to show, what was asked of it, and the answer to each request. */
export const coach = {
  audio: "https://audio.test/", feed: nobody(), asked: [] as CoachAction[],
  answer: ((): Response => Response.json({ ok: true })) as (action: CoachAction) => Response | Promise<Response>,
};
function coachAnswer(init?: RequestInit): Response | Promise<Response> {
  if (net.signal === "offline") throw new TypeError("Failed to fetch");
  if (init?.method !== "POST") return Response.json(coach.feed);
  const action = JSON.parse(String(init.body)) as CoachAction; coach.asked.push(action);
  return action.action === "audio" ? Response.json({ audioUrl: `${coach.audio}${action.id}` }) : coach.answer(action);
}
/** What the server holds of the body: null is a server that has nothing to say (an error). */
export const body: { dynamic: unknown; nights: unknown } = { dynamic: null, nights: null };
const bodyAnswer = async (answer: unknown) => {
  if (net.signal === "offline") throw new TypeError("Failed to fetch");
  const held = await answer;
  return held === null ? Response.json({ error: { code: "internal", message: "no" } }, { status: 500 }) : held instanceof Response ? held.clone() : Response.json(held);
};
async function fetchOfDevice(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input);
  if (path === "/api/health/routine?training=1") return Response.json({ snapshot: null });
  if (path.startsWith("/api/health/daily?")) return Response.json({ days: [], sources: [] });
  if (path.startsWith("/api/training/sessions")) return opts().fetchImpl(input, init);
  if (path.startsWith("/api/training/prior")) {
    if (net.signal === "offline") throw new TypeError("Failed to fetch");
    return routes.getPrior(new Request(`http://app.test${path}`, { headers: init?.headers }));
  }
  if (path.startsWith("/api/training/history?")) {
    if (net.signal === "offline") throw new TypeError("Failed to fetch");
    return routes.getHistory(new Request(`http://app.test${path}`, { headers: init?.headers }));
  }
  if (path.startsWith("/api/health/workouts?")) {
    if (net.signal === "offline") throw new TypeError("Failed to fetch");
    return routes.getWorkouts(new Request(`http://app.test${path}`, { headers: init?.headers }));
  }
  if (path === "/api/training/coach") return coachAnswer(init);
  if (path.startsWith(coach.audio)) return net.signal === "offline" ? Promise.reject(new TypeError("Failed to fetch")) : new Response("sound");
  if (path.startsWith("/api/nutrition/dynamic?")) return bodyAnswer(body.dynamic);
  if (path.startsWith("/api/health/sleep?")) return bodyAnswer(body.nights);
  strays.push(path); throw new TypeError("Failed to fetch");
}
export function setUpScreen(): void {
  setUpDevices(); configure({ asyncUtilTimeout: 5000 });
  const realFetch = globalThis.fetch;
  beforeEach(() => { nativeDialogs(); localStorage.clear(); strays.length = 0;
    body.dynamic = null; body.nights = null;
    coach.feed = nobody(); coach.asked = []; coach.answer = () => Response.json({ ok: true });
    globalThis.fetch = fetchOfDevice as typeof fetch; });
  afterEach(() => { cleanup(); globalThis.fetch = realFetch; expect(strays).toEqual([]); });
}
/** The screen with its "More" row open, where a lift, a ride or a run starts without a plan. It is there during a session too, only hidden. */
export async function openTrain(more = true): Promise<void> {
  markAccountReady(h); render(createElement(TrainingArea));
  await screen.findByRole("region", { name: "Training sessions" });
  if (more) openMore();
}
export function openMore(): void {
  const row = screen.queryByRole("button", { name: "More", hidden: true }); if (row?.getAttribute("aria-expanded") === "false") fireEvent.click(row);
}
/** Opens one row of "More", such as History. */
export const openRow = async (name: string) => { const row = await button(name); if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row); };
/** A session from the list under History. */
export const tapSession = async (name: string | RegExp) => { await openRow("History"); await tap(name); };
export async function reopen(device: "phone" | "tablet" = "phone", userId?: string): Promise<void> {
  cleanup(); await pickUp(device, userId); await openTrain();
}
export async function wait(minutes: number): Promise<void> {
  clock(minutes); await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
}
export async function signal(next: typeof net.signal): Promise<void> {
  net.signal = next; await act(async () => { window.dispatchEvent(new Event(next === "offline" ? "offline" : "online")); });
}
export const button = (name: string | RegExp) => screen.findByRole("button", { name });
export const tap = async (name: string | RegExp) => { fireEvent.click(await button(name)); };
export const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
export const confirm = async (name: string) => {
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
};
export const sees = (text: string | RegExp) => screen.findByText(text);
export const gone = (text: string | RegExp) => waitFor(() => expect(screen.queryByText(text)).toBeNull());
export const chooseExercise = async (name: string) => {
  fireEvent.change(await screen.findByLabelText("Exercise"), { target: { value: name } });
  await tap("Use this exercise");
};
export async function lift(exercise = "Squat"): Promise<void> {
  await openTrain(); await tap("Start lift"); await chooseExercise(exercise);
}
export async function figures(weight: string, reps: string): Promise<void> { type("Weight", weight); type("Reps", reps); }
export const restLeft = async () => (await screen.findByRole("timer", { name: "Rest left" })).textContent;
export const elapsed = () => screen.getAllByRole("timer").find((t) => /^Active time|^$/.test(t.getAttribute("aria-label") ?? ""))?.textContent;
