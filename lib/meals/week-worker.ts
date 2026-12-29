/** Searches a week off the main thread: a second of work on a phone would freeze the sheet. */
import { searchWeek, type WeekProblem } from "@/lib/meals/week-search";

self.addEventListener("message", (event: MessageEvent<WeekProblem>) => {
  (self as unknown as Worker).postMessage(searchWeek(event.data));
});
