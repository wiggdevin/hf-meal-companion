import { describe, expect, it } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import { REMINDER_GONE } from "@/lib/coach/actions/set-reminder";
import type { Reminder } from "@/lib/reminders/types";
import { gateReminders, KEPT, NO_TIME, NOT_SET, reminderReply, REMINDERS_OFF, TOO_LATE, WHOSE_WORDS, type ReminderTurn } from "@/lib/server/coach-turn/reminder-gate";

const TODAY = "2026-09-18", WATER = { kind: "log_water", date: TODAY, ml: 250 } as unknown as CoachActionInput;
const chicken = { kind: "set_reminder", text: "Take the chicken out", time: "17:00", date: TODAY } as const;
const turn = (over: Partial<ReminderTurn> = {}): ReminderTurn => ({ actions: [chicken], reply: "I'll remind you at 5:00 pm.", question: "remind me to take the chicken out at 5", earlier: [],
  coachSaid: null, about: null, today: TODAY, time: "12:30", zone: "America/Denver", known: new Map(), on: true, final: false, ...over });
/** The model is asked once to put it right. After that the reminder is left out, and the reply says so. */
const refused = (over: Partial<ReminderTurn>, refusal: string | undefined, why?: RegExp) => {
  const first = gateReminders(turn(over)), last = gateReminders(turn({ ...over, final: true }));
  if (why) expect(first.correction).toMatch(why); else expect(first.correction).toBeUndefined();
  expect(last).toEqual({ actions: (over.actions ?? []).filter(({ kind }) => !kind.endsWith("_reminder")), ...(refusal && { refusal }) });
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
describe("the gate for a reminder that is there", () => {
  const ID = "3f1b1a2c-0000-4000-8000-000000000777", OTHER = ID.replace("777", "999");
  const stretch: Reminder = { id: ID, text: "Stretch for ten minutes", time: "08:00", date: null, days: [1, 2, 3, 4, 5], zone: "America/Denver", nextAt: "2026-09-21T14:00:00Z", lastAt: null, lastResult: null };
  const known = new Map([[ID, stretch]]), del = (...ids: string[]) => ({ kind: "delete_reminder", ids }) as const;
  const at9 = { kind: "set_reminder" as const, entryId: ID, text: stretch.text, time: "09:00", weekdays: [1, 2, 3, 4, 5] } satisfies CoachActionInput;
  it("changes it with words that are in it, also right after it was set", () => {
    expect(gateReminders(turn({ known, question: "move my stretch reminder to 9", actions: [at9] })).actions).toEqual([at9]);
    expect(gateReminders(turn({ known, question: "make that 9", earlier: ["remind me to stretch every weekday at 8"], coachSaid: "I'll remind you every weekday at 8:00 am.", actions: [at9] })).actions).toEqual([at9]);
    const walk = { ...at9, time: "08:00", text: "Walk for ten minutes" };
    expect(gateReminders(turn({ known, question: "change my stretch reminder to walk", actions: [walk] })).actions, "the time stays, so nobody has to name it").toEqual([walk]);
    refused({ known, question: "change my stretch reminder to walk", actions: [{ ...walk, time: "07:00" }] }, NO_TIME, /no time/);
  });
  it("deletes what they asked to go, and nothing else", () => {
    expect(gateReminders(turn({ known, question: "stop reminding me to stretch", actions: [del(ID)], reply: "I deleted it." }))).toEqual({ actions: [del(ID)] });
    refused({ known, question: "what is my stretch reminder?", actions: [del(ID), WATER], reply: "Gone." }, KEPT, /did not ask/);
  });
  it("knows only the reminders of this account", () => {
    refused({ known, question: "delete my walk reminder", actions: [del(OTHER)], reply: "Gone." }, REMINDER_GONE, /not in THEIR REMINDERS/);
    refused({ known, question: "delete both reminders", actions: [del(ID, OTHER)], reply: "Gone." }, REMINDER_GONE, /not in THEIR REMINDERS/);
    refused({ question: "move my stretch reminder to 9", actions: [at9] }, REMINDER_GONE, /not in THEIR REMINDERS/);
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
  it("says that one changed", () => expect(reminderReply([{ ...chicken, entryId: "3f1b1a2c-0000-4000-8000-000000000777" }], here, 1)).toBe("Changed. I'll remind you today at 5:00 pm."));
  it("says it when no phone gets reminders", () =>
    expect(reminderReply([chicken], here, 0)).toBe("I saved your reminder for today at 5:00 pm. It cannot reach you yet, because reminders are off on every phone. Turn them on in Settings › Reminders."));
});
