import { describe, expect, it } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import { asksAbout, gateReminders, IN_SETTINGS, NO_TIME, NOT_SET, reminderReply, REMINDERS_OFF, TOO_LATE, WHOSE_WORDS, type ReminderTurn } from "@/lib/server/coach-turn/reminder-gate";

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
  it("takes an answer to its own lines, and no other answer", () => {
    const after = (coachSaid: string, question = "5 pm") => gateReminders(turn({ earlier: ["remind me to take the chicken out"], coachSaid, question })).actions.length;
    for (const line of [NOT_SET, NO_TIME, `Your lunch is at 1. ${WHOSE_WORDS}`, TOO_LATE, "Tell me what time, and I'll set it.", "What time should I remind you? Any time works.", "Shall I set it for 5 pm?"]) expect(after(line), line).toBe(1);
    for (const line of ["Which meal?", "Rice and chicken. Shall I log it?", "Your chicken is 170 g."]) expect(after(line), line).toBe(0);
    expect(after("Shall I set it for 5 pm?", "no, forget it")).toBe(0);
    expect(asksAbout(null)).toBe(false);
  });
  it("sets none for words that only name one", () => {
    for (const question of ["My alarm goes off at 5 and I skip breakfast", "That reminded me, the chicken was out at 5"]) refused({ question, reply: "Good to know." }, NOT_SET, /did not ask/);
  });
  it("makes no second one out of a change, and claims none", () => {
    for (const question of ["cancel my 5 pm reminder", "change my chicken reminder from 4 to 5"]) {
      expect(gateReminders(turn({ question, actions: [WATER, chicken], reply: "Ok." }))).toEqual({ actions: [WATER], refusal: IN_SETTINGS });
      expect(gateReminders(turn({ question, actions: [], reply: "I've cancelled your 5 pm reminder." }))).toEqual({ actions: [], refusal: IN_SETTINGS });
    }
    expect(gateReminders(turn({ question: "cancel my 4 pm reminder and remind me at 5 to take the chicken out" })).actions).toEqual([chicken]);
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
    refused({ actions: [{ ...chicken, text }] }, WHOSE_WORDS, /missing: 500, g\./);
    const pointed = { question: "remind me about that at 5", actions: [{ ...chicken, text: "Marinate the tofu" }] };
    refused(pointed, WHOSE_WORDS, /marinate, tofu/);
    expect(gateReminders(turn({ ...pointed, coachSaid: "Marinate the tofu for an hour first." })).actions).toHaveLength(1);
    expect(gateReminders(turn({ ...pointed, about: "Marinated tofu bowl" })).actions).toHaveLength(1);
  });
  it("takes no amount from the clock, an old message or the coach", () => {
    const pills = (text: string, over: Partial<ReminderTurn> = {}) => refused({ question: "remind me to take my insulin this evening at 8", earlier: ["log 40 g of rice"], actions: [{ ...chicken, text, time: "20:00" }], ...over }, WHOSE_WORDS, /missing/);
    pills("Take 8 insulin"); pills("Take 40 insulin"); pills("Do not take my insulin"); pills("Take all my insulin");
    pills("Take 5 g of insulin", { coachSaid: "Take 5 g of creatine." });
    pills("Take 5 g of creatine", { question: "remind me about that at 8", coachSaid: "Take 5 g of creatine." });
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
