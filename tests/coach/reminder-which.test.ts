import { describe, expect, it } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import type { Reminder } from "@/lib/reminders/types";
import { gateReminders, KEPT, NOT_SET, ONE_DAY, type ReminderTurn } from "@/lib/server/coach-turn/reminder-gate";

const TODAY = "2026-12-26", TOMORROW = "2026-12-27", EVERY = [0, 1, 2, 3, 4, 5, 6];
const id = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`;
const one = (n: number, text: string, time: string, days: number[] | null): Reminder => ({ id: id(n), text, time, days, date: days ? null : TOMORROW, zone: "Europe/Berlin", nextAt: "2026-12-27T07:00:00Z", lastAt: null, lastResult: null });
const [STRETCH, PILLS, YOGA, MUM, WATER, BANK] = [1, 2, 3, 4, 5, 6];
const known = new Map([one(STRETCH, "Stretch", "08:00", [1, 2, 3, 4, 5, 6, 7]), one(PILLS, "Take my pills", "20:00", [1, 2, 3, 4, 5, 6, 7]), one(YOGA, "Yoga", "18:00", [1, 3, 5]), one(MUM, "Call mum", "09:00", null), one(WATER, "Drink water", "10:00", [1, 2, 3, 4, 5]), one(BANK, "Call the bank", "11:00", null)].map((of) => [of.id, of]));
const del = (...ids: number[]): CoachActionInput => ({ kind: "delete_reminder", ids: ids.map(id) });
const change = (n: number, over: { time?: string; date?: string; weekdays?: number[]; text?: string } = {}): CoachActionInput => {
  const { text, time, days, date } = known.get(id(n))!; return { kind: "set_reminder", entryId: id(n), text, time, ...(days ? { weekdays: days.map((day) => day % 7) } : { date: date! }), ...over };
};
const add = (text: string, time: string, date = TODAY): CoachActionInput => ({ kind: "set_reminder", text, time, date });
type Said = Partial<Pick<ReminderTurn, "earlier" | "coachSaid" | "reply" | "final">>;
const gate = (question: string, actions: CoachActionInput[], said: Said = {}) => gateReminders({ actions, reply: "Ok.", question, earlier: [], coachSaid: null, about: null, today: TODAY, time: "12:30", zone: "Europe/Berlin", known, on: true, final: false, ...said });
const passes = (rows: readonly (readonly [string, CoachActionInput | CoachActionInput[]])[], said?: Said) => { for (const [question, of] of rows) expect(gate(question, [of].flat(), said), question).toEqual({ actions: [of].flat() }); };
const stops = (rows: readonly (readonly [string, CoachActionInput | CoachActionInput[]])[], refusal: string, said?: Said) => {
  for (const [question, of] of rows) expect(gate(question, [of].flat(), { ...said, final: true }), question).toEqual({ actions: [], refusal });
};
const JUST: Said = { earlier: ["remind me to stretch every day at 8"], coachSaid: "I'll remind you every day at 8:00 am." };

describe("the reminder that they mean", () => {
  it("goes, however they say it", () => passes([
    ["cancel my stretch reminder", del(STRETCH)], ["get rid of the yoga one", del(YOGA)], ["I'm done with the yoga reminders", del(YOGA)], ["quit reminding me to stretch", del(STRETCH)], ["forget the reminder to call mum", del(MUM)], ["take the stretch reminder off", del(STRETCH)],
    ["dont remind me to stretch anymore", del(STRETCH)], ["never remind me to stretch again", del(STRETCH)], ["cancel my medication reminder", del(PILLS)], ["I don't need the medication reminder any more", del(PILLS)], ["Delete the 8 am reminder", del(STRETCH)], ["cancel my 8 am and 6 pm reminders", del(STRETCH, YOGA)],
    ["delete stretch, yoga", del(STRETCH, YOGA)], ["clear everything", del(1, 2, 3, 4, 5, 6)], ["delete all reminders except my pills", del(1, 3, 4, 5, 6)], ["Cancel tomorrow's call mum reminder", del(MUM)], ["When I am away I need no yoga reminder, delete it", del(YOGA)],
    ["delete the 8 am one and remind me to stretch at 9 pm today", [del(STRETCH), add("Stretch", "21:00")]],
  ]));
  it("changes, however they say it", () => passes([
    ["move yoga to 7 pm", change(YOGA, { time: "19:00" })], ["remind me 30 minutes earlier to stretch", change(STRETCH, { time: "07:30" })], ["8 is too early for stretching, make it 9", change(STRETCH, { time: "09:00" })], ["remind me to stretch at 9, delete the old one", change(STRETCH, { time: "09:00" })],
    ["change stretch to 9 and yoga to 7 pm", [change(STRETCH, { time: "09:00" }), change(YOGA, { time: "19:00" })]], ["change my pill reminder to 9 pm", change(PILLS, { time: "21:00" })], ["postpone calling mum to Monday", change(MUM, { date: "2026-12-28" })], ["call the yoga reminder Pilates", change(YOGA, { text: "Pilates" })],
    ["remind me about yoga on Sunday too", change(YOGA, { weekdays: [1, 3, 5, 0] })], ["make my yoga reminder Tuesday and Thursday", change(YOGA, { weekdays: [2, 4] })], ["no stretch reminder on Sundays", change(STRETCH, { weekdays: [1, 2, 3, 4, 5, 6] })],
  ]));
  it("is the one that was just set, when they name none", () => {
    passes([["make it 9", change(STRETCH, { time: "09:00" })], ["I meant 8 pm", change(STRETCH, { time: "20:00" })], ["pm not am", change(STRETCH, { time: "20:00" })], ["just once", { kind: "set_reminder", entryId: id(STRETCH), text: "Stretch", time: "08:00", date: TOMORROW }],
      ["make it 9, I want to sleep longer", change(STRETCH, { time: "09:00" })], ["never mind", del(STRETCH)], ["no wait, I don't want it", del(STRETCH)]], JUST);
    stops([["cancel it", del(YOGA)], ["make it 9", change(YOGA, { time: "09:00" })], ["remove the rice from my lunch", del(STRETCH)], ["log 2 eggs at 9", change(STRETCH, { time: "09:00" })], ["thank you!", del(STRETCH)]], KEPT, JUST);
  });
  it("is never another one", () => stops([
    ["cancel my stretch reminder", del(PILLS)], ["change my stretch reminder to 9", change(PILLS, { time: "09:00" })], ["cancel my stretch reminder and log 2 eggs", del(STRETCH, PILLS)], ["cancel my stretch and yoga reminders", del(1, 2, 3, 4, 5, 6)],
    ["cancel the reminder to call mum", del(BANK)], ["delete all reminders except my pills", del(1, 2, 3)], ["delete everything but my pills reminder", del(PILLS)], ["cancel my 7 am reminder", del(STRETCH)], ["change my pill reminder to 9 pm", change(PILLS, { time: "22:00" })],
  ], KEPT));
  it("stays when they only ask about it, or want to keep it", () => {
    stops([["why did my stretch reminder stop?", del(STRETCH)], ["did you delete my stretch reminder?", del(STRETCH)], ["how do I delete a reminder?", del(STRETCH)], ["don't delete my stretch reminder", del(STRETCH)]], KEPT);
    stops([["keep it", del(STRETCH)], ["wait, which one is that?", del(STRETCH)], ["no", del(STRETCH)]], KEPT, { earlier: ["cancel my stretch reminder"], coachSaid: "Shall I delete your stretch reminder?" });
  });
  it("is a new one when they set one more", () => {
    passes([["remind me to stretch at 6 pm too", add("Stretch", "18:00")], ["remind me again at 9 pm to take my pills", add("Take my pills", "21:00")], ["set my alarm for 7", add("Alarm", "07:00", TOMORROW)], ["make the reminder for 5 pm: call the bank", add("Call the bank", "17:00")]]);
    stops([["remind me to stretch at 6 pm too", change(STRETCH, { time: "18:00" })], ["remind me again at 9 pm to take my pills", change(PILLS, { time: "21:00" })]], NOT_SET);
  });
});
describe("one day of a reminder that comes again and again", () => {
  it("never ends or moves all of them", () => {
    stops(["cancel Friday's stretch reminder", "cancel my stretch reminder on the 31st", "stop my stretch reminder until January", "stop reminding me to stretch for a week", "no stretch reminder this week please", "pause my stretch reminder", "skip Monday's stretch reminder"].map((question) => [question, del(STRETCH)]), ONE_DAY);
    stops([["cancel the water reminder on Monday", del(WATER)], ["cancel next Monday's yoga reminder", del(YOGA)], ["move Friday's yoga reminder to 7 pm", change(YOGA, { time: "19:00" })], ["move next Monday's yoga reminder to 7 pm", change(YOGA, { time: "19:00" })],
      ["move the yoga reminder to 7 pm on Friday", change(YOGA, { time: "19:00", weekdays: [5] })], ["move it to 9 just this once", change(STRETCH, { time: "09:00" })]], ONE_DAY);
  });
  it("is all of them when the day is its only one, or when the change is for good", () => {
    const only = new Map([[id(9), one(9, "Weigh myself", "07:00", [1])]]);
    expect(gateReminders({ actions: [del(9)], reply: "Ok.", question: "delete my Monday reminder", earlier: [], coachSaid: null, about: null, today: TODAY, time: "12:30", zone: "Europe/Berlin", known: only, on: true, final: false })).toEqual({ actions: [del(9)] });
    passes([["from tomorrow move my stretch reminder to 9", change(STRETCH, { time: "09:00" })], ["delay my stretch reminder until 9", change(STRETCH, { time: "09:00" })]]);
  });
  it("adds a day and keeps the others", () => stops([["remind me about yoga on Sunday too", change(YOGA, { weekdays: [0] })]], KEPT));
});
describe("a reply that says it is done, with nothing done", () => {
  const out = (question: string, reply: string, said: Said = {}) => gate(question, [], { ...said, reply }).correction;
  it("does not go out", () => {
    for (const reply of ["Done, it's gone.", "Done!", "No problem, I won't remind you any more.", "All set. You won't get it again.", "I've cancelled your stretch reminder.", "Sure."]) expect(out("cancel my stretch reminder", reply), reply).toMatch(/does nothing/);
    for (const reply of ["Your stretch reminder now comes at 9:00 am.", "I'll remind you at 9:00 am.", "Got it, 9 am it is."]) expect(out("change my stretch reminder to 9", reply), reply).toMatch(/does nothing/);
    for (const reply of ["Got it. You'll hear from me at 5 pm.", "Done!", "Sure, 5 pm it is."]) expect(out("remind me to stretch at 5 pm", reply), reply).toMatch(/no set_reminder/);
    for (const question of ["What about my stretch reminder, can you cancel it?", "Is it possible to delete my stretch reminder?", "I am tired"]) expect(out(question, "I've cancelled your stretch reminder."), question).toMatch(/does nothing/);
    for (const reply of ["I'll remind you tomorrow.", "I'll remind you tomorrow at 17:00."]) expect(out("I should walk tomorrow", reply), reply).toMatch(/promise none/);
    expect(out("delete it", "Ok, done.", JUST)).toMatch(/does nothing/); expect(out("I should walk", "I'll remind you at 8:00 am to walk.", JUST)).toMatch(/promise none/);
  });
  it("says what is there when they ask whether it is gone", () => {
    expect(gate("did you delete my stretch reminder?", [], { reply: "Yes, your stretch reminder is deleted.", final: true })).toEqual({ actions: [], refusal: "That reminder is still there: every day at 8:00 am." });
    expect(gate("did you move the yoga reminder to 7?", [], { reply: "Yes, I moved your yoga reminder to 7:00 pm.", final: true }).refusal).toBe("That reminder is still there: every Mon, Wed, and Fri at 6:00 pm.");
  });
  it("goes out when it is true, asks back, says no, or is about something else", () => {
    for (const [question, reply, said] of [["did you delete my swim reminder?", "Yes, your swim reminder is deleted."], ["did you move the yoga reminder?", "Yes, I moved your yoga reminder to 6:00 pm."], ["is my stretch reminder set?", "Yes, your stretch reminder is set."], ["thanks", "You're welcome! I'll remind you at 8:00 am.", JUST],
      ["cancel my swim reminder", "I don't see a swim reminder. Which one do you mean?"], ["remind me every 2 hours to drink", "I can remind you once or on days of the week. When?"], ["my reminders stopped coming", "Open Settings › Reminders and turn them on."], ["don't delete my yoga reminder", "Ok, it stays."],
      ["I set my alarm for 6 every day, should I eat before the gym?", "A banana is enough."], ["save this recipe so I don't forget", "Saved."], ["how much protein is in tofu?", "Done. It has 12 g."], ["good morning", "Good morning!", JUST]] as [string, string, Said?][]) expect(gate(question, [], { ...said, reply }), question).toEqual({ actions: [] });
  });
});
it("takes no word of theirs for an order to delete when it is what they want to remember", () =>
  stops([["remind me to cancel my gym membership tomorrow at 9", del(STRETCH)]], KEPT));
it("repeats on every day only when they said so", () => expect(gate("remind me to stretch at 9 pm", [{ kind: "set_reminder", text: "Stretch", time: "21:00", weekdays: EVERY }]).correction).toMatch(/asked for it once/));
