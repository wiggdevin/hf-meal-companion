/** Runs the week search in a worker, or here where the browser has none or it does not start. */
import { searchWeek, type WeekProblem } from "@/lib/meals/week-search";

export type WeekSearch = (problem: WeekProblem) => Promise<number[]>;
/** A slow phone needs a few seconds. After this long the worker is not coming back. */
export const SEARCH_WAIT_MS = 20_000;

export const runWeekSearch: WeekSearch = (problem) => new Promise((resolve, reject) => {
  const here = () => { try { resolve(searchWeek(problem)); } catch (cause) { reject(cause); } };
  if (typeof Worker === "undefined") { here(); return; }
  let worker: Worker;
  try { worker = new Worker(new URL("./week-worker.ts", import.meta.url), { type: "module" }); } catch { here(); return; }
  const end = () => { clearTimeout(late); worker.terminate(); };
  const late = setTimeout(() => { end(); reject(new Error("Planning your week took too long. Try fewer days.")); }, SEARCH_WAIT_MS);
  worker.onmessage = (event: MessageEvent<number[]>) => { end(); resolve(event.data); };
  worker.onerror = () => { end(); here(); };
  worker.postMessage(problem);
});
