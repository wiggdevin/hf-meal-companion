import { expect, it } from "vitest";
import { whenOf, type ReminderTime } from "@/lib/reminders/types";

const HERE = { today: "2026-12-30", zone: "America/Denver" };
const at = (over: Partial<ReminderTime>) => whenOf({ time: "17:00", date: null, days: null, zone: HERE.zone, ...over }, HERE);
it("says when a reminder comes in the words that a person uses", () => {
  expect([at({ date: "2026-12-30" }), at({ date: "2026-12-31", time: "08:05" }), at({ date: "2027-01-05" }), at({ date: "2026-12-28" })])
    .toEqual(["Today at 5:00 pm", "Tomorrow at 8:05 am", "Tue, Jan 5, 2027 at 5:00 pm", "Mon, Dec 28 at 5:00 pm"]);
  expect([[1, 2, 3, 4, 5, 6, 7], [5, 4, 3, 2, 1], [1], [7, 6], [1, 3, 5]].map((days) => at({ days })))
    .toEqual(["Every day at 5:00 pm", "Every weekday at 5:00 pm", "Every Monday at 5:00 pm", "Every Sat and Sun at 5:00 pm", "Every Mon, Wed, and Fri at 5:00 pm"]);
});
it("names the zone when they are somewhere else now", () => {
  expect(at({ date: "2026-12-30", zone: "America/New_York" })).toBe("Today at 5:00 pm, New York time");
  expect(whenOf({ time: "17:00", date: "2026-12-30", days: null, zone: "Asia/Kolkata" }, { ...HERE, zone: "Asia/Calcutta" }), "one zone with two names").toBe("Today at 5:00 pm");
});
