import { describe, expect, it } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import { REMINDER_GONE } from "@/lib/coach/actions/set-reminder";
import type { Reminder } from "@/lib/reminders/types";
import { asksAbout, gateReminders, KEPT, NO_TIME, NOT_SET, ONE_DAY, reminderReply, REMINDERS_OFF, TOO_LATE, WHOSE_WORDS, type ReminderTurn } from "@/lib/server/coach-turn/reminder-gate";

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
  it("takes an answer to its own lines, and no other answer", () => {
    const after = (coachSaid: string, question = "5 pm") => gateReminders(turn({ earlier: ["remind me to take the chicken out"], coachSaid, question })).actions.length;
    for (const line of [NOT_SET, NO_TIME, `Your lunch is at 1. ${WHOSE_WORDS}`, TOO_LATE, "Tell me what time, and I'll set it.", "What time should I remind you? Any time works.", "Shall I set it for 5 pm?"]) expect(after(line), line).toBe(1);
    for (const line of ["Which meal?", "Rice and chicken. Shall I log it?", "Your chicken is 170 g."]) expect(after(line), line).toBe(0);
    expect(after("Shall I set it for 5 pm?", "no, forget it")).toBe(0);
    expect(asksAbout(null)).toBe(false);
  });
  it("takes a yes to the time that it proposed", () => {
    const proposed = { earlier: ["remind me to take the chicken out"], coachSaid: "Shall I remind you today at 5 pm?" };
    expect(gateReminders(turn({ ...proposed, question: "yes please" })).actions).toEqual([chicken]);
    refused({ ...proposed, question: "yes please", coachSaid: "Shall I remind you to do that?" }, NO_TIME, /no time/);
    refused({ ...proposed, question: "yes", actions: [{ ...chicken, text: "Take 2 chickens out" }], coachSaid: "Shall I remind you at 5 pm to take 2 chickens out?" }, WHOSE_WORDS, /2/);
  });
  it("sets none for words that only name one", () => {
    for (const question of ["My alarm goes off at 5 and I skip breakfast", "That reminded me, the chicken was out at 5"]) refused({ question, reply: "Good to know." }, NOT_SET, /did not ask/);
  });
  it("makes no second one out of a change, and claims none", () => {
    for (const question of ["cancel my 5 pm reminder", "change my chicken reminder from 4 to 5"]) {
      refused({ question, actions: [WATER, chicken], reply: "Ok." }, KEPT, /with its entryId/);
      refused({ question, actions: [], reply: "I've cancelled your 5 pm reminder." }, KEPT, /does nothing/);
    }
    expect(gateReminders(turn({ question: "cancel my 4 pm reminder and remind me at 5 to take the chicken out" })).actions).toEqual([chicken]);
    expect(gateReminders(turn({ question: "did you delete my reminder?", actions: [], reply: "Yes, I deleted your reminder." })), "nothing to do").toEqual({ actions: [] });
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
    expect(gateReminders(turn({ on: false, actions: [WATER], reply: "Logged." })), "the reply says nothing about it").toEqual({ actions: [WATER], refusal: REMINDERS_OFF });
    expect(gateReminders(turn({ on: false, question: "log 250 ml of water", actions: [WATER], reply: "Logged." }))).toEqual({ actions: [WATER] });
  });
});
describe("the gate for a reminder that is there", () => {
  const ID = "3f1b1a2c-0000-4000-8000-000000000777", OTHER = ID.replace("777", "999"), SECOND = ID.replace("777", "778");
  const stretch: Reminder = { id: ID, text: "Stretch for ten minutes", time: "08:00", date: null, days: [1, 2, 3, 4, 5], zone: "America/Denver", nextAt: "2026-09-21T14:00:00Z", lastAt: null, lastResult: null };
  const known = new Map([[ID, stretch], [SECOND, { ...stretch, id: SECOND, text: "Take 2 vitamins", time: "09:30", days: null, date: "2026-09-19" }]]), del = (...ids: string[]) => ({ kind: "delete_reminder" as const, ids });
  const at9 = { kind: "set_reminder" as const, entryId: ID, text: stretch.text, time: "09:00", weekdays: [1, 2, 3, 4, 5] } satisfies CoachActionInput, vitamins = { kind: "set_reminder" as const, entryId: SECOND, text: "Take 2 vitamins", time: "10:00", date: "2026-09-19" };
  const passes = (over: Partial<ReminderTurn>) => expect(gateReminders(turn({ known, reply: "Ok.", ...over })), over.question).toEqual({ actions: over.actions });
  const after = { earlier: ["remind me to stretch every weekday at 8"], coachSaid: "I'll remind you every weekday at 8:00 am." };
  it("changes it, also right after it was set", () => {
    passes({ question: "move my stretch reminder to 9", actions: [at9] }); passes({ ...after, question: "make that 9", actions: [at9] }); passes({ ...after, question: "remind me at 9 instead", actions: [at9] });
    passes({ question: "move my vitamin reminder to 10", actions: [vitamins] }); passes({ question: "yes", earlier: ["my stretch reminder is too early"], coachSaid: "Shall I move that reminder to 9 am?", actions: [at9] });
    passes({ ...after, question: "Saturdays too", actions: [{ ...at9, time: "08:00", weekdays: [1, 2, 3, 4, 5, 6] }] });
  });
  it("changes only what they said", () => {
    const walk = { ...at9, time: "08:00", text: "Walk for ten minutes" }, question = "change my stretch reminder to walk";
    passes({ question, actions: [walk] });
    refused({ known, question, actions: [{ ...walk, time: "07:00" }] }, NO_TIME, /no time/);
    refused({ known, question, actions: [{ ...walk, text: "Walk for 20 minutes" }] }, WHOSE_WORDS, /20/);
    refused({ known, ...after, question: "make that 9", actions: [{ ...at9, weekdays: [0, 1, 2, 3, 4, 5, 6] }] }, KEPT, /other days. Send its weekdays: \[1,2,3,4,5\]/);
    refused({ known, ...after, question: "make that 9", actions: [{ kind: "set_reminder", entryId: ID, text: stretch.text, time: "09:00", date: "2026-09-19" }] }, KEPT, /other days/);
    refused({ known, ...after, question: "thanks", actions: [at9] }, KEPT, /did not ask for a reminder to change/);
    refused({ known, question: "remind me every weekday at 9 to stretch", actions: [at9] }, NOT_SET, /new reminder/);
  });
  it("deletes what they asked to go, and nothing else", () => {
    passes({ question: "stop reminding me to stretch", actions: [del(ID)], reply: "I deleted it." }); passes({ question: "delete all my reminders", actions: [del(ID, SECOND)] });
    passes({ question: "the stretch one", earlier: ["delete my reminder"], coachSaid: KEPT, actions: [del(ID)] });
    passes({ question: "yes", earlier: ["my stretch reminder is annoying"], coachSaid: "Do you want me to delete the stretch reminder?", actions: [del(ID)] });
    refused({ known, question: "what is my stretch reminder?", actions: [del(ID), WATER], reply: "Gone." }, KEPT, /did not ask/);
    refused({ known, question: "never mind", earlier: ["delete my reminder"], coachSaid: KEPT, actions: [del(ID)] }, KEPT, /did not ask/);
    refused({ known, question: "clear my shopping list", actions: [del(ID)] }, KEPT, /did not ask/);
    refused({ known, question: "delete my stretch reminder", actions: [del(ID, SECOND)] }, KEPT, /spoke of one/);
  });
  it("never ends or moves every day for the sake of one", () => {
    refused({ known, question: "cancel tomorrow's stretch reminder", actions: [del(ID)] }, ONE_DAY, /one day of it/);
    refused({ known, question: "move tomorrow's stretch reminder to 9", actions: [at9] }, ONE_DAY, /one day of it/);
    passes({ question: "yes", earlier: ["cancel tomorrow's stretch reminder"], coachSaid: ONE_DAY, actions: [del(ID)] });
    passes({ question: "cancel tomorrow's vitamin reminder", actions: [del(SECOND)] }); passes({ question: "from tomorrow move my stretch reminder to 9", actions: [at9] });
  });
  it("keeps what is asked to go when only the promise beside it is wrong", () => {
    expect(gateReminders(turn({ known, question: "delete my vitamin reminder", actions: [del(SECOND)], reply: "Gone. I'll remind you at 7 am.", final: true }))).toEqual({ actions: [del(SECOND)], refusal: NOT_SET });
  });
  it("lets the coach say what is set, when it is so", () => {
    const says = (reply: string, question = "is my stretch reminder set?") => gateReminders(turn({ known, question, actions: [], reply }));
    expect(says("Yes, your stretch reminder is set for 8:00 am on weekdays.")).toEqual({ actions: [] });
    expect(says("Yes, your stretch reminder is set for 7:00 am.").correction).toMatch(/promise none/);
    expect(says("I'll remind you at 8:00 am.", "remind me to walk at 8").correction, "they want a new one").toMatch(/has no set_reminder/);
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
