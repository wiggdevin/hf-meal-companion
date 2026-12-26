import { describe, expect, it } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import { gateReminders, NO_TIME, NOT_SET, reminderReply, REMINDERS_OFF, TOO_LATE, WHOSE_WORDS, type ReminderTurn } from "@/lib/server/coach-turn/reminder-gate";

const TODAY = "2026-09-18", WATER = { kind: "log_water", date: TODAY, ml: 250 } as unknown as CoachActionInput;
const chicken = { kind: "set_reminder", text: "Take the chicken out", time: "17:00", date: TODAY } as const;
const turn = (over: Partial<ReminderTurn> = {}): ReminderTurn => ({ actions: [chicken], reply: "I'll remind you at 5:00 pm.", question: "remind me to take the chicken out at 5", earlier: [],
  coachSaid: null, about: null, today: TODAY, time: "12:30", zone: "America/Denver", on: true, final: false, ...over });
/** The model is asked once to put it right. After that the reminder is left out, and the reply says so. */
const refused = (over: Partial<ReminderTurn>, refusal: string | undefined, why?: RegExp) => {
  const first = gateReminders(turn(over)), last = gateReminders(turn({ ...over, final: true }));
  if (why) expect(first.correction).toMatch(why); else expect(first.correction).toBeUndefined();
  expect(last).toEqual({ actions: (over.actions ?? []).filter(({ kind }) => kind !== "set_reminder"), ...(refusal && { refusal }) });
};
describe("the gate for a reminder from a chat", () => {
  it("lets through what they asked for, with the other things they asked for", () => {
    expect(gateReminders(turn())).toEqual({ actions: [chicken] });
    expect(gateReminders(turn({ actions: [WATER, chicken] }))).toEqual({ actions: [WATER, chicken] });
    expect(gateReminders(turn({ question: "remind me to stretch every weekday at 8", actions: [{ kind: "set_reminder", text: "Stretch", time: "08:00", weekdays: [1, 2, 3, 4, 5] }] })).actions).toHaveLength(1);
  });
  it("lets through the answer to its own question about the time", () => {
    const asked = { earlier: ["remind me to take the chicken out"], coachSaid: "What time should I remind you?" };
    expect(gateReminders(turn({ ...asked, question: "5 pm" })).actions).toEqual([chicken]);
    refused({ ...asked, coachSaid: "Your chicken is 170 g.", question: "I ate at 5" , actions: [chicken] }, NOT_SET, /did not ask/);
  });
  it("sets none that nobody asked for", () => {
    refused({ actions: [chicken, WATER], question: "log 250 ml of water", reply: "Logged 250 ml. I'll remind you at 5 to take the chicken out." }, NOT_SET, /did not ask/);
    refused({ actions: [chicken, WATER], question: "log 250 ml of water", reply: "Logged 250 ml." }, undefined);
  });
  it("promises none that it does not set", () => {
    refused({ actions: [] }, NOT_SET, /has no set_reminder/);
    expect(gateReminders(turn({ actions: [WATER], reply: "Logged. What time should I remind you?" }))).toEqual({ actions: [WATER] });
  });
  it("invents no time and no repetition", () => {
    refused({ question: "remind me to take the chicken out", actions: [chicken] }, NO_TIME, /no time/);
    refused({ question: "remind me on Monday at 8 to take the chicken out", actions: [{ kind: "set_reminder", text: chicken.text, time: "08:00", weekdays: [1] }] }, NOT_SET, /asked for it once/);
  });
  it("takes no words that they did not say, but takes what they point at", () => {
    const text = "Take 500 g of chicken out";
    refused({ actions: [{ ...chicken, text }] }, WHOSE_WORDS, /did not say: 500, g\./);
    const pointed = { question: "remind me about that at 5", actions: [{ ...chicken, text: "Marinate the tofu" }] };
    refused(pointed, WHOSE_WORDS, /marinate, tofu/);
    expect(gateReminders(turn({ ...pointed, coachSaid: "Marinate the tofu for an hour first." })).actions).toHaveLength(1);
    expect(gateReminders(turn({ ...pointed, about: "Marinated tofu bowl" })).actions).toHaveLength(1);
  });
  it("sets none for a moment that is over", () => {
    refused({ time: "17:00", actions: [chicken] }, TOO_LATE, /it is 17:00 on 2026-09-18 now/);
    expect(gateReminders(turn({ time: "16:59" })).actions).toHaveLength(1);
    expect(gateReminders(turn({ time: "17:00", actions: [{ ...chicken, date: "2026-09-19" }] })).actions).toHaveLength(1);
  });
  it("says that it cannot, while this server has no key, and asks the model nothing", () => {
    expect(gateReminders(turn({ on: false, actions: [WATER, chicken] }))).toEqual({ actions: [WATER], refusal: REMINDERS_OFF });
    expect(gateReminders(turn({ on: false, actions: [], reply: "I'll remind you at 5." }))).toEqual({ actions: [], refusal: REMINDERS_OFF });
    expect(gateReminders(turn({ on: false, actions: [WATER], reply: "Logged." }))).toEqual({ actions: [WATER] });
  });
});
describe("what the reply says", () => {
  const here = { today: TODAY, zone: "America/Denver" };
  it("names the moment, never the words", () => {
    expect(reminderReply([chicken], here, 1)).toBe("I'll remind you today at 5:00 pm.");
    expect(reminderReply([chicken], here, null), "nobody knows how many phones").toBe("I'll remind you today at 5:00 pm.");
    expect(reminderReply([{ ...chicken, date: "2026-09-25" }], here, 2)).toBe("I'll remind you on Fri, Sep 25 at 5:00 pm.");
    expect(reminderReply([{ kind: "set_reminder", text: "Stretch", time: "08:00", weekdays: [0] }, chicken], here, 1)).toBe("I'll remind you every Sunday at 8:00 am and today at 5:00 pm.");
  });
  it("says it when no phone gets reminders", () =>
    expect(reminderReply([chicken], here, 0)).toBe("I saved your reminder for today at 5:00 pm. It cannot reach you yet, because reminders are off on every phone. Turn them on in Settings › Reminders."));
});
