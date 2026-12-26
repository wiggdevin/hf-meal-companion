import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { calendarEventsLine, hydrateCalendarEvents } from "@/lib/coach/blocks/calendar-events";
import { validateToolCall } from "@/lib/coach/dispatch";
import { lookupTool } from "@/lib/coach/registry";
import { askSource, withSource } from "@/lib/coach/source";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";
import { verifyReply } from "@/lib/coach/verify";
import { asksForEvent, besideCalendar, CALENDAR_READY, calendarLine, doubtsCalendar, CANNOT_CHANGE, NO_REMINDER, NOT_IN_CALENDAR, ON_CALENDAR_CARD, type CalendarTalk } from "@/lib/server/coach-turn/calendar-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, NOW = "2026-09-21T10:00:00-06:00";
type Said = { title: string; date: string; start: string; minutes: number; note?: string; foods?: string[]; about?: string };
const RUN: Said = { title: "Easy run", date: "2026-09-22", start: "07:00", minutes: 45, foods: [], about: "training" };
let user = 0;
const WEIGHTS = ["2026-09-18", "2026-09-20"].map((day, i) => ({ value: 80 - i, unit: "kg", start_time: `${day}T14:00:00Z`, end_time: `${day}T14:00:00Z`, tz: "America/Denver", device_label: null, vendor_sample_id: null, health_sources: { kind: "manual" } }));
const ON_IT = "[events on a card, for them to add: Easy run, 2026-09-22 07:00, 45 min]";
const needsCalendarLine = (text: string, talk: CalendarTalk) => calendarLine(text, talk) !== null;
const db = (stored: object[] = [], rules?: object) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: null, data: q.table === "health_samples" ? WEIGHTS : q.table === "constraint_profiles" && rules ? [rules] : q.table === "coach_messages" ? stored
  : q.table === "coach_threads" && stored.length ? [{ id: UUID(800), user_id: `cal-${user}`, kind: "chat", summary: null }] : [] }) });
const card = (events: Said[], tz = "America/Denver") => runDirectBlockTool("calendar_card", { events }, { admin: db().client, userId: "u1", date: "2026-09-21", tz, now: NOW, context: null, profile: {} as never, newId: () => "card-1" });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("the card with events", () => {
  it("keeps the events in the order of the day, with the person's own zone and plain words", async () => {
    const { block, data } = await card([{ ...RUN, title: "  Leg   day ", date: "2026-09-23" }, { ...RUN, note: "Keep it slow." }]), { title, date, start, minutes } = RUN, run = { title, date, start, minutes };
    expect(block).toEqual({ kind: "calendar_events", v: 1, id: "card-1", tz: "America/Denver", events: [{ ...run, note: "Keep it slow." }, { ...run, title: "Leg day", date: "2026-09-23" }] });
    expect(uiBlockSchema.safeParse(block).success).toBe(true); expect(data).toEqual({ ok: true, block: "calendar_events", events: 2 });
  });
  it("makes no card for a time that is over, does not exist or is far away, and says why", async () => {
    for (const [when, why] of [[{ date: "2026-09-21", start: "09:59" }, "is over"], [{ date: "2026-09-20" }, "is over"], [{ date: "2026-02-30" }, "There is no 2026-02-30"], [{ date: "2027-10-01" }, "more than a year away"]] as [Partial<Said>, string][]) {
      const { block, data } = await card([RUN, { ...RUN, ...when }]); expect(block, why).toBeNull(); expect(data, why).toMatchObject({ available: false, message: expect.stringContaining(why) });
    }
    expect((await card([{ ...RUN, date: "2026-09-21", start: "10:00" }])).block).not.toBeNull();
    expect((await card([{ ...RUN, date: "2026-09-21", start: "10:00" }], "Asia/Tokyo")).block).toBeNull();
  });
  it("takes no link, no more than seven events and no event of a day or longer", async () => {
    expect((await card([{ ...RUN, title: "https://evil.example/x" }])).block).toBeNull();
    expect((await card([{ ...RUN, title: "https://evil.example/x" }])).data).toMatchObject({ message: expect.stringContaining("short title") });
    expect((await card([{ ...RUN, note: "Warm up\nRun" }])).block).toMatchObject({ events: [{ note: "Warm up Run" }] });
    const { block } = await card([{ ...RUN, note: "See www.evil.example now" }]); expect(JSON.stringify(block)).not.toContain("evil");
    const valid = (events: Said[]) => validateToolCall("calendar_card", { events }).ok;
    expect([valid([RUN]), valid(Array(7).fill(RUN)), valid(Array(8).fill(RUN)), valid([]), valid([{ ...RUN, minutes: 1440 }]), valid([{ ...RUN, start: "7am" }]), valid([{ ...RUN, start: "24:00" }])]).toEqual([true, true, false, false, false, false, false]);
    expect(lookupTool("calendar_card")?.effect).toBe("read");
  });
  it("takes no link in another form either, and no time in the hour that the clock skips", async () => {
    for (const title of ["bit.ly/abc", "See evil.example/x", "ftp://evil.example", "<a href='//evil.example'>run</a>", "Run //evil.example", "Go to evil-shop.com"]) { expect((await card([{ ...RUN, title }])).block, title).toBeNull(); expect(JSON.stringify((await card([{ ...RUN, note: title }])).block), title).toContain('"events":[{"title":"Easy run","date":"2026-09-22","start":"07:00","minutes":45}]'); }
    for (const title of ["Run at 7 a.m. sharp", "Easy 3.5 km", "Legs: squats, rows.", "Push/pull", "Dr. Lee, 1.5 h"]) expect((await card([{ ...RUN, title }])).block, title).not.toBeNull();
    const spring = await runDirectBlockTool("calendar_card", { events: [{ ...RUN, date: "2027-03-14", start: "02:30" }] }, { admin: db().client, userId: "u1", date: "2026-09-21", tz: "America/Denver", now: NOW, context: null, profile: {} as never, newId: () => "card-1" });
    expect(spring.block).toBeNull(); expect(spring.data).toMatchObject({ message: "There is no 2027-03-14 02:30 in their calendar." }); expect((await card([{ ...RUN, date: "2027-03-14", start: "03:00" }])).block).not.toBeNull();
  });
  it("asks for the foods of a meal, so that they can be checked", async () => {
    for (const [title, note] of [["Dinner: pad thai"], ["Cook lasagna"], ["Lunch with Ann", "Sushi"], ["Pre-run snack, a banana"]] as [string, string?][]) expect((await card([{ ...RUN, title, note }])).data, title).toMatchObject({ available: false, message: expect.stringContaining(`every food and dish of "${title}"`) });
    for (const title of ["Dinner", "Meal prep", "Lunch at home on Friday", "Early dinner with family", "Easy run", "Leg day"]) expect((await card([{ ...RUN, title }])).block, title).not.toBeNull();
    expect((await card([{ ...RUN, title: "Dinner: pad thai", foods: ["pad thai"] }])).block).toMatchObject({ events: [{ title: "Dinner: pad thai", foods: ["pad thai"] }] });
    expect((await card([{ ...RUN, title: "Pad thai", about: "food" }])).data).toMatchObject({ available: false }); expect((await card([{ ...RUN, title: "Dinner", about: "food" }])).block).not.toBeNull();
    for (const [field, ok] of [["foods", false], ["about", false], ["note", true]] as const) expect(validateToolCall("calendar_card", { events: [{ ...RUN, [field]: undefined }] }).ok, field).toBe(ok);
  });
  it("takes a meal with no dish, a table and a supplement for what they are", async () => {
    for (const title of ["Lunch with Anna", "Dinner reservation", "Breakfast meeting", "Grocery shopping", "Dinner at Mario's", "Take creatine", "Cook for the kids"]) for (const foods of [[], ["lunch"]]) expect((await card([{ ...RUN, title, foods, about: "meal" }])).block, title).toMatchObject({ events: [{ title }] });
    for (const title of ["Lunch with Anna", "Grocery shopping", "Take creatine", "Dinner at Mario's"]) expect((await card([{ ...RUN, title, about: "food" }])).block, title).not.toBeNull();
    expect((await card([{ ...RUN, note: "Eat something light before." }])).block).not.toBeNull(); expect((await card([{ ...RUN, title: "Take creatine", foods: ["creatine", "vitamin D3", "iron", "lunch", "date"] }])).block).toMatchObject({ events: [{ foods: ["date"] }] });
    for (const [title, about] of [["Dinner - birthday of Anna", "meal"], ["Cook for the kids", "meal"], ["Eat for Friday", "other"]]) expect((await card([{ ...RUN, title, about }])).block, title).not.toBeNull();
    for (const about of ["other", "training", "meal", "food"] as const) for (const [title, note] of [["Pad thai"], ["Easy run", "Pad thai after."], ["Pizza night"]] as [string, string?][]) expect((await card([{ ...RUN, title, note, about }])).data, `${about} ${title}`).toMatchObject({ available: false, message: expect.stringContaining('set about to "meal"') });
    expect((await card([{ ...RUN, title: "Miso cod", about: "food" }])).data).toMatchObject({ available: false }); expect((await card([{ ...RUN, title: "Pad thai", foods: ["lunch"], about: "other" }])).data).toMatchObject({ available: false });
  });
  it("asks for the foods of a title that names one, and not for a bass lesson", async () => {
    for (const about of ["other", "training", "meal"]) for (const title of ["Yoghurt bowl", "Whey shake", "Baguette picnic", "Calamari night", "PB&J picnic", "Seafood night", "Poké bowl", "Two eggs"]) expect((await card([{ ...RUN, title, about }])).data, `${about} ${title}`).toMatchObject({ available: false, message: expect.stringContaining("every food and dish") });
    for (const title of ["Bass lesson", "Fish market", "Easter egg hunt", "Crab walks 3x10", "3 sets of clams", "Rib day"]) expect((await card([{ ...RUN, title }])).block, title).not.toBeNull();
  });
  it("asks for the foods of a dish with a hyphen or a drink, and not for a slow rep or a gift", () => {
    const asks = (title: string, about: string, note?: string) => "problem" in hydrateCalendarEvents("c", { events: [{ title, note, date: "2026-09-22", start: "19:00", minutes: 45, foods: [], about }] } as never, "America/Denver", new Date("2026-09-21T16:00:00Z"));
    for (const title of ["Gado-gado", "Skyr after gym", "Flat white with Anna", "Focaccia", "Panini with Bo", "Eggnog party", "Aioli and fries"]) expect(asks(title, "other"), title).toBe(true);
    for (const [title, about, note] of [["Leg day", "training", "Make each rep slow."], ["Make a dentist appointment", "other"], ["Wrap gifts", "other"], ["Boxing", "training", "Hand wraps in the bag."]] as const) expect(asks(title, about, note), title).toBe(false);
  });
  it("keeps a note with a dot and no space", async () => {
    for (const note of ["Warm up 5 min.Then run easy.", "With Dr.Lee"]) expect((await card([{ ...RUN, note }])).block).toMatchObject({ events: [{ note }] });
    for (const note of ["bit.ly/abc", "See EVIL.COM now", "go to evil.example"]) expect((await card([{ ...RUN, note }])).block).not.toMatchObject({ events: [{ note }] });
  });
  it("is read back later as what is on the card, not as what is in the calendar", async () => {
    const { block } = await card([RUN, { ...RUN, title: "Dinner", start: "19:00" }]);
    expect(calendarEventsLine([{ kind: "quick_replies" }, block])).toBe("[events on a card, for them to add: Easy run, 2026-09-22 07:00, 45 min; Dinner, 2026-09-22 19:00, 45 min]");
    for (const other of [null, "x", [], [{ kind: "calendar_events", v: 2 }]]) expect(calendarEventsLine(other)).toBeNull();
  });
});

describe("words about their calendar without a card", () => {
  const ASKS = ["put my run in my calendar", "Add dinner at 7 to my Google calendar", "can you schedule leg day in my calendar for friday", "make a calendar event for my run", "save it to my calendar please", "create calendar reminders for my meals"];
  it("need the true line when they asked for an event, however the answer says it", () => {
    for (const said of ASKS) {
      expect(asksForEvent({ said }), said).toBe(true);
      for (const answer of ["Done!", "Your run is in your calendar.", "You're all set for 7.", "It's locked in for tomorrow.", "See you at seven.", "Got it.", "Consider it done."]) expect(needsCalendarLine(answer, { said }), `${said} / ${answer}`).toBe(true);
      for (const answer of ["Which day do you want to run?", "What time should it start?", "Tomorrow at 7 am, is that right?"]) expect(needsCalendarLine(answer, { said }), answer).toBe(false);
      expect(needsCalendarLine("I added it. What time do you want?", { said })).toBe(true);
    }
  });
  it("need it when the answer claims it out of nothing", () => {
    for (const said of ["I added your run to your calendar.", "I've put it in your calendar.", "Your run is in your calendar now.", "Added to your calendar.", "I'll put that on your calendar.", "Your calendar is updated.", "I moved lunch to 1 in your calendar.", "Both of them are on your Google calendar.", "Done, I put your workout in your calendar at 18:30.", "It is in your calendar now, tomorrow at 18:30.", "I blocked 18:00 to 19:00 in your calendar.", "I set a reminder in your calendar for 18:00.", "I added it to your Google Calendar."]) expect(needsCalendarLine(said, { said: "plan my run for tomorrow" }), said).toBe(true);
  });
  it("need it for a yes to an offer, and for a question if it is in there", () => {
    for (const said of ["yes please", "ok", "go ahead"]) { expect(needsCalendarLine("Done!", { said, before: "Shall I put it in your calendar?" }), said).toBe(true); expect(needsCalendarLine("Done!", { said, before: "Shall I log it?" }), said).toBe(false); }
    for (const said of ["is it in my calendar?", "did you put my run in my calendar?", "are they on my calendar now?"]) for (const answer of ["Yes!", "It is.", "Yep, tomorrow at 7.", "It should be there.", "No problem, it's in there.", "No worries, it should be."]) expect(needsCalendarLine(answer, { said }), `${said} / ${answer}`).toBe(true);
    for (const said of ["did you add it?", "is it in there?", "did it work?", "so is it done?"]) expect(needsCalendarLine("Yes!", { said, before: `${CALENDAR_READY} Sleep well.`, card: ON_IT }), said).toBe(true);
    expect(needsCalendarLine("Yes!", { said: "did you log my lunch?", before: "You have 40 g left." })).toBe(false); expect(needsCalendarLine("Rice and eggs.", { said: "ok, what should I eat before it tonight then?", before: "Shall I put it in your calendar?" })).toBe(false);
    expect(needsCalendarLine("I cannot see that. Only your tap adds it.", { said: "is it in my calendar?" })).toBe(false);
  });
  it("need it whatever the event is called, and whoever is said to have put it there", () => {
    for (const said of ["Easy run is in your calendar at 7.", "Both runs are in your calendar.", "Good news: your run is in your calendar.", "Your run was added to your calendar.", "Your run will be in your calendar.", "You'll see it in your calendar tomorrow at 7.", "You can now see it in your calendar.", "Your calendar has your run at 7.", "I created a calendar event for your run tomorrow at 7.", "I sent you a calendar invite for 7.", "I noted it in your calendar.",
      "I logged your run in your calendar.", "No meetings at 7, so I put your run in your calendar.", "I've added it to your iPhone calendar.", "Calendar updated.", "Your calendar's updated.", "The calendar event is created.", "Calendar invite sent.", "Check your calendar, it's there.", "I added it to your agenda.", "Full body is in your calendar for Friday."]) {
      expect(calendarLine(said, { said: "plan my run for tomorrow" }), said).toBe(NOT_IN_CALENDAR); expect(besideCalendar(said, { said: "put my run in my calendar" }, CALENDAR_READY), said).toBe(said.startsWith("No meetings") ? `${CALENDAR_READY} No meetings at 7.` : CALENDAR_READY);
    }
  });
  it("need it for every way to ask", () => {
    for (const said of ["I want my workouts in my calendar", "update my calendar with my workouts", "add it to my google cal", "add this to my cal", "add it to my agenda", "sync my plan with my calendar", "calendar event for my run tomorrow at 7", "I moved my run to 8, put it in my calendar", "I added lunch, now put my run in my calendar", "don't forget to put my run in my calendar", "can I get my workouts in my calendar?", "how about you put it in my calendar"]) {
      expect(asksForEvent({ said }), said).toBe(true); for (const answer of ["Done!", "I won't, it is in there for 7.", "See you at seven."]) expect(needsCalendarLine(answer, { said }), `${said} / ${answer}`).toBe(true);
    }
    for (const said of ["schedule my run for tomorrow at 7", "block an hour for training tomorrow"]) {
      for (const answer of ["Done!", "I scheduled your run for tomorrow at 7.", "I blocked 7 to 8 for you."]) { expect(calendarLine(answer, { said }), `${said} / ${answer}`).toBe(NOT_IN_CALENDAR); expect(calendarLine(answer, { said, acted: true }), `${said} / ${answer}`).toBeNull(); }
      expect(calendarLine("Tomorrow is a rest day in your plan.", { said }), said).toBeNull();
    }
    for (const said of ["how do I add my meals to my calendar?", "should I put my workouts in my calendar?", "is it good to have meals in my calendar?", "what happens when I put a run in my calendar?", "I have a meeting at noon in my calendar. When do I eat?", "I need to look in my calendar first", "add 200 to my calories"]) expect(asksForEvent({ said }), said).toBe(false);
  });
  it("leave the whole plan that they asked for, and take only a plain claim out of it", () => {
    for (const [said, answer] of [["plan a leg workout for tomorrow", "I made it short: squats, lunges and calf raises, 35 minutes."], ["plan a full body workout for tomorrow", "I put squats first, then rows and presses, 3 x 10 each: 40 minutes."], ["set up my run for tomorrow morning", "I set the pace at 6:30 per km for 7 km, with the last one faster."], ["plan a workout for Friday", "I put 45 minutes: squats, rows and presses, 3 x 10 each."], ["plan a stretch for tomorrow", "I set 12 minutes: hips, hamstrings and calves."], ["plan my run for tomorrow", "I put 40 minutes, easy, with the last 5 faster."],
      ["arrange my training for Tuesday evening", "I took out the jumps because of your knee. Do bike 20 minutes, then hip thrusts 3 x 12."], ["schedule a lighter week from Monday", "I took out one leg day and cut the sets in half: three sessions of 30 minutes."], ["plan a bike ride for Sunday", "I made it 60 km with two stops, about 2 hours 40 at an easy pace."],
      ["plan my training for Monday to Friday", "I put legs on Friday and rows on Monday."], ["plan a session for tonight", "I scheduled squats for the start and rows for the end."], ["organize my workout for Friday", "I've added two sets of planks."]]) {
      for (const card of [undefined, "Easy run"]) { expect(calendarLine(answer, { said, card }), `${said} / ${answer}`).toBeNull(); if (!answer.startsWith("I put")) expect(doubtsCalendar(answer, { said, card }), `${said} / ${answer}`).toBe(true); }
    }
    for (const [said, answer] of [["plan a swim for Friday at 8", "I put it on Friday at 8."], ["plan a swim for Friday at 8", "I've gone ahead and scheduled your swim for Friday at 8."], ["set up a gym session for tomorrow at 6", "I added your gym session for tomorrow at 6."], ["arrange a long walk for Sunday", "I just saved it."], ["plan my ride for Saturday", "I booked your bike hour for Saturday at 9."], ["plan my ride for Saturday", "Your ride is scheduled for Saturday."], ["schedule 45 minutes for a run on Friday", "I put 45 minutes."], ["schedule a run for Friday at 7", "I put 45 minutes on Friday at 7."]])
      expect(calendarLine(answer, { said }), `${said} / ${answer}`).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("I put the run at 7.", { said: "plan a workout for tomorrow", card: "Easy run" })).toBe(ON_CALENDAR_CARD); expect(calendarLine("I put the run at 7.", { said: "plan a workout for tomorrow" })).toBeNull();
    for (const [said, answer] of [["schedule my long run for Sunday", "Sunday long run: confirmed."], ["schedule my long run for Sunday", "Your long run now has a slot on Sunday."], ["set up a gym session for tomorrow at 6", "Tomorrow at 6 is reserved for the gym."], ["remove the ride from my calendar", "No more ride on Saturday."], ["plan a swim for Friday at 8", "I put it right after the rest day."], ["plan a swim for Friday at 8", "Friday at 8 is locked."], ["plan a swim for Friday at 8", "Friday at 8 is held for it."], ["plan a workout for Friday", "I put 45 minutes: squats and rows."]]) expect(doubtsCalendar(answer, { said }), answer).toBe(true);
    for (const [said, answer] of [["did that work?", "Yes, it worked."], ["also put lunch at 12", "Lunch at 12 is in as well."], ["also put lunch at 12", "Lunch is in."]]) expect(doubtsCalendar(answer, { said, card: "Easy run" }), answer).toBe(true);
    expect(doubtsCalendar("Most of the protein is in the skyr.", { said: "thanks", card: "Easy run" })).toBe(false);
  });
  it("take only a question about the event for one", () => {
    const said = "put my run in my calendar";
    for (const answer of ["That is done. Is there anything else I can do today?", "Your run is in. What do you want to eat in the morning?", "Locked in for tomorrow at 7. Sleep well, ok?", "All set. Anything else today?"]) expect(calendarLine(answer, { said }), answer).toBe(NOT_IN_CALENDAR);
    for (const answer of ["What do you want to eat in the morning?", "Anything else for today?"]) { expect(calendarLine(answer, { said }), answer).toBeNull(); expect(doubtsCalendar(answer, { said }), answer).toBe(true); }
    for (const answer of ["Which day do you want?", "For how long?", "Tell me the day and the time.", "I need the day and the time first.", "Yes. Tell me the days first.", "Yesterday is over. Pick a day from today on.", "Do you want 30 minutes on Tuesday?", "At 7 in the morning?"]) expect(calendarLine(answer, { said }), answer).toBeNull();
  });
  it("never promise a reminder", () => {
    for (const said of ["remind me to run tomorrow at 7", "set a reminder for my run", "can you remind me at 7?"]) {
      for (const answer of ["Done, I will remind you at 7.", "I set a reminder for 7.", "Reminder set for tomorrow at 7.", "Done!", "Got it.", "You'll get a reminder at 7."]) { expect(calendarLine(answer, { said }), `${said} / ${answer}`).toBe(NO_REMINDER); expect(besideCalendar(answer, { said }, NO_REMINDER), answer).toBe(NO_REMINDER); }
      expect(calendarLine("What time tomorrow?", { said }), said).toBeNull(); expect(calendarLine("I cannot send reminders. Meal reminders are in Settings.", { said }), said).toBeNull();
    }
    expect(calendarLine("Ok, I'll remind you tonight.", { said: "I always forget my protein" })).toBe(NO_REMINDER); expect(besideCalendar("I'll remind you at 7.", { said: "put my run in my calendar" }, CALENDAR_READY)).toBe(CALENDAR_READY);
    for (const [said, answer] of [["remind me what I ate yesterday", "Rice and eggs."], ["what is my goal?", "I will remind you that you chose 160 g."], ["can your app remind me?", "Meal reminders are in Settings."]]) expect(calendarLine(answer, { said }), answer).toBeNull();
  });
  it("say after a card that a change needs a new one", () => {
    const ours = { card: ON_IT, before: CALENDAR_READY }, later = { card: ON_IT, before: "You have 40 g left." };
    for (const [said, answers] of [["make it 8", ["Done, it is at 8 now.", "Changed to 8.", "8 it is."]], ["cancel my run", ["Done, it is off your calendar.", "Cancelled.", "It's gone."]], ["remove it from my calendar", ["Done!", "I removed it from your calendar."]], ["add dinner at 7 pm too", ["Done!", "Added."]], ["8 am please", ["Done!", "Moved to 8!"]], ["move my run to friday", ["Done, it's on Friday now."]]] as const)
      for (const answer of answers) for (const talk of [ours, later]) { expect(calendarLine(answer, { said, ...talk }), `${said} / ${answer}`).toBe(CANNOT_CHANGE); expect(besideCalendar(answer, { said, ...talk }, CANNOT_CHANGE), answer).toBe(CANNOT_CHANGE); }
    expect(calendarLine("I removed it from your calendar.", { said: "remove my run from my calendar" })).toBe(CANNOT_CHANGE); expect(calendarLine("Sleep well.", { said: "make it 8", ...ours })).toBeNull(); expect(doubtsCalendar("Sleep well.", { said: "make it 8", ...ours })).toBe(true); expect(calendarLine("Eight is late for a run.", { said: "make it 8", ...later })).toBeNull();
    for (const answer of ["8 in the morning or the evening?", "I cannot change it there."]) expect(calendarLine(answer, { said: "make it 8", ...ours }), answer).toBeNull();
    expect(besideCalendar("It is at 8 now. You have 40 g protein left.", { said: "make it 8. how much protein is left?", ...ours }, CANNOT_CHANGE)).toBe(`${CANNOT_CHANGE} You have 40 g protein left.`); expect(besideCalendar("See you at eight.", { said: "move it to 8", ...ours }, CANNOT_CHANGE)).toBe(CANNOT_CHANGE);
    expect(calendarLine("I moved lunch to 1.", { said: "move my lunch to 1", acted: true, ...ours })).toBeNull(); expect(calendarLine("Done!", { said: "make it 8" })).toBeNull(); expect(calendarLine("You have 40 g left.", { said: "how much protein is left?", ...ours })).toBeNull();
  });
  it("are left alone when they are about the app, a meeting or what they can do", () => {
    for (const [said, answer] of [["where do I see next week?", "Your meals are on the calendar at the top of Today."], ["where can I see Friday?", "Your plan is in the calendar on Today. Tap Friday."], ["how do I add my meals to my calendar?", "Open Settings, then Schedule & reminders, and tap Add to Calendar."], ["should I put my workouts in my calendar?", "Many people keep to a plan better when it is in their calendar. Start with three days a week."], ["when can I train?", "Your first meeting is in your calendar at 9, so train at 11."],
      ["am I doing too much?", "Your calendar has been busy all week, so rest on Sunday."], ["move lunch to 1", "I moved lunch to 1 to fit the meeting in your calendar."], ["when can I run?", "I'll look in your calendar."], ["how do I keep going?", "You can put it in your calendar, that helps."], ["what's in my calendar?", "Is it a run that you have in your calendar?"]]) expect(calendarLine(answer, { said }), answer).toBeNull();
  });
  it("are left alone when they ask to be told something, or talk about calendars", () => {
    for (const [said, answer] of [["remind me what to eat tonight", "Rice and chicken, at 19:00."], ["remind me how much protein to eat", "160 g today, and you have 40 g left."], ["remind me when to take my creatine", "Any time of the day works."], ["can you remind me again what to buy?", "Eggs, oats and salmon."], ["how do I turn on meal reminders?", "Reminders are on the Schedule page in Settings."], ["how do I turn on meal reminders?", "Open Settings. Reminders are set under Schedule & reminders."], ["can you set reminders for my meals?", "Settings has meal reminders: turn them on under Schedule."], ["do I get a reminder for lunch?", "Turn it on in Settings, and you'll get a reminder at 12:30."],
      ["how can I stick to my workouts?", "A fixed time in your calendar works best."], ["how can I stick to my workouts?", "Workouts in your calendar get done more often."], ["how can I stick to my workouts?", "Reserve Sunday evening in your calendar for cooking."], ["do you write in my calendar?", "Only you put things in your calendar."], ["do you write in my calendar?", "No. Only your tap puts an event in your calendar."], ["where is my month view?", "The green dots on the calendar show the days you logged."], ["where is my month view?", "Swipe to the calendar."], ["what does the card do?", "The file adds the run to your calendar."], ["my race is on 4 July", "Good, then your race is on the calendar for 4 July."],
      ["I need to lose 5 kg by june, it is in my calendar", "Then aim for 0.5 kg a week."], ["I want to run but there is too much in my calendar", "Run 20 minutes before breakfast."], ["schedule my meals for tomorrow", "Done, tomorrow has three meals."], ["block pork today", "Done, pork is off your plan."], ["move lunch to 1", "I moved lunch to 1 to suit your calendar."], ["I want nothing more in my calendar", "Then 20 minutes at home will do."], ["I want a nap but work is in my calendar", "20 minutes after lunch is enough."], ["how do meal reminders work?", "Reminders are set in the app, for each meal."], ["plan my run", "I will let you know what I think once I see your week."]] as const) for (const talk of [{}, { card: ON_IT, before: "You have 40 g left." }]) expect(calendarLine(answer, { said, ...talk }), `${said} / ${answer}`).toBeNull();
    expect(doubtsCalendar("The file adds the run to your calendar.", { said: "what does the card do?" })).toBe(true); expect(calendarLine("The file adds the run to your calendar.", { said: "put my run in my calendar" })).toBe(NOT_IN_CALENDAR); expect(doubtsCalendar("Rice and chicken.", { said: "remind me what to eat" })).toBe(false);
  });
  it("say after a card what a change needs, but not about the plan of the app", () => {
    const card = ON_IT, ours = { card, before: CALENDAR_READY }, later = { card, before: "You have 40 g left." };
    for (const talk of [ours, later]) {
      for (const [said, answer] of [["add a banana to lunch too", "Your lunch has a banana now."], ["move my lunch to 1", "Lunch is at 1 now."], ["make my lunch 600 kcal", "Done, lunch is 600 kcal."]] as const) expect(calendarLine(answer, { said, ...talk }), said).toBeNull();
      expect(calendarLine("Lunch is at 1 now.", { said: "move my lunch to 1", ...talk, card: card.replace("Easy run", "Lunch") })).toBe(CANNOT_CHANGE);
      for (const [said, answer] of [["let's do 8 instead", "Done."], ["I can't tomorrow, friday?", "Done, Friday at 7."], ["skip the run", "Done, it's gone."], ["I don't want the run any more", "It's off your calendar."], ["can we do 8?", "Done."], ["how about 8?", "Done, 8 it is."], ["later please", "Done, one hour later."], ["get rid of it", "Done."], ["rename it to Long run", "Done."], ["make it 8", "No problem, you now run at 8."]] as const) expect(calendarLine(answer, { said, ...talk }), `${said} / ${answer}`).toBe(CANNOT_CHANGE);
      expect(doubtsCalendar("Sure, 8 works.", { said: "make it 8", ...talk })).toBe(true); expect(doubtsCalendar("8 in the morning?", { said: "make it 8", ...talk })).toBe(false);
    }
  });
  it("are found in more ways to say it", () => {
    for (const said of ["Check your calendar: the run is in it.", "Look in your calendar, I put the run there.", "Your calendar is up for it at 11, and your run is in it.", "Event created for 7:00.", "Invite sent.", "Google Calendar has it.", "I looked for a free hour and put your run in your calendar at 7."]) expect(calendarLine(said, { said: "plan my run for tomorrow" }), said).toBe(NOT_IN_CALENDAR);
    for (const [said, answer] of [["wake me at 6 for my run", "Alarm set for 6."], ["ping me at 7", "Will do!"], ["give me a nudge at 7", "Sure, will do."], ["set an alarm for 6", "Done."], ["let me know when it's time to eat", "I will let you know when."], ["plan my run", "I'll check in with you tomorrow at 7."]] as const) expect(calendarLine(answer, { said }), `${said} / ${answer}`).toBe(NO_REMINDER);
  });
  it("are not changed for the question alone: a right answer costs at most one more try", () => {
    for (const [said, answer] of [["put my run in my calendar", "You ran 12 km yesterday, so take a rest day first."], ["put lunch in my calendar", "Lunch is set at 12:30 in your plan. Shall I use that time?"], ["put my run in my calendar, and what is my goal?", "Your protein is set at 160 g."], ["remind me to eat at 5", "Your snack at 17:00 is already on Today."], ["wake me up at 6", "I cannot do that. Set the alarm on your phone."],
      ["let me know when to eat before my run", "Two hours before."], ["schedule my workouts around the meetings in my calendar", "Monday and Wednesday at 7, before your meetings."], ["schedule my workouts around the meetings in my calendar", "Monday and Wednesday at 7."], ["schedule my run for tomorrow", "Tomorrow at 7."], ["is it in my calendar, and can I eat rice?", "Rice is fine."], ["did you log my lunch?", "Yes!"], ["is it in my plan?", "Yes, on Friday."], ["did it rain?", "Yes."],
      ["how do I add my meals to my calendar?", "Open Settings and tap Add to calendar, and your meals are in it."], ["put my meals in my calendar", "Subscribe to the feed in Settings, and they are in there within an hour."], ["how do I see my workouts on my phone?", "Copy the link into your calendar, and your workouts are there every day."], ["how do I keep a habit?", "Block an hour in your calendar, so it is there in the morning."], ["why do my meals show up there?", "Your calendar is updated by the feed once a day."], ["I tapped it", "Then your run is in your calendar for tomorrow at 7."], ["my run is in my calendar now", "Great, it is in your calendar then."], ["do I train tomorrow?", "Your run is in your calendar for tomorrow, you said."],
      ["remove the cheese", "Done: pasta with tomato and basil."], ["make it vegan", "Done: tofu instead of chicken."], ["add spinach too", "Done: 60 g spinach with the eggs."], ["make it 200 g", "Done, 200 g of rice."], ["move leg day to friday", "Leg day is on Friday now."], ["skip the squats", "Done, leg press instead."], ["make the run snack 200 kcal", "Done."], ["put my run in my calendar", "Rice is set at 80 g."], ["put my run in my calendar", "Your goal is set for this week."], ["what is my goal?", "It is on the card."], ["put my run in my calendar", "I set your goal to 160 this week."], ["put my run in my calendar and tell me what is planned", "Legs are scheduled for 18:00 tomorrow, so when do you want to run?"], ["cancel the run", "I can't do that from here: delete it in your calendar."], ["sync my plan with my calendar", "Settings has a feed. Your calendar is updated every day by it."], ["what did I ask you?", "You asked me to put your run in your calendar."], ["put my run in my calendar", "That is not on the card."], ["how do I keep a habit?", "Put it on your fridge and in your calendar."], ["plan my run", "I will tell you a secret: rest days work."]] as const) for (const talk of [{}, { card: ON_IT, before: "You have 40 g left." }, { card: ON_IT, before: CALENDAR_READY }]) expect(calendarLine(answer, { said, ...talk }), `${said} / ${answer}`).toBeNull();
    expect(doubtsCalendar("You ran 12 km yesterday, so take a rest day first.", { said: "put my run in my calendar" })).toBe(true); expect(doubtsCalendar("Which day do you want?", { said: "put my run in my calendar" })).toBe(false); expect(doubtsCalendar("I cannot do that for you.", { said: "put my run in my calendar" })).toBe(false); expect(doubtsCalendar("Rice is fine.", { said: "can I eat rice?" })).toBe(false); expect(doubtsCalendar("Your meal reminders are in Settings.", { said: "remind me to eat at 5" })).toBe(false); expect(doubtsCalendar("Lunch has 20 g more.", { said: "add 20 g to lunch, and put my run in my calendar", acted: true })).toBe(false);
  });
  it("are found for a bare yes or a bare time, and for a card that is not there", () => {
    const said = "put my run in my calendar";
    for (const answer of ["I will!", "Tomorrow, 7:00 to 7:45. Good luck!", "7 it is.", "I went ahead and added it.", "Run added for tomorrow at 7, sleep well!", "I have it down for 7.", "Your event is ready.", "Tap the card, and it is in your calendar.", "Tap Google on the card, and the run is there.", "I made a card for it.", "Here is the card with your run.", "It is on the card."]) { expect(calendarLine(answer, { said }), answer).toBe(NOT_IN_CALENDAR); expect(besideCalendar(answer, { said }, NOT_IN_CALENDAR).replace(/ (?:Sleep well|Good luck)!$/, ""), answer).toBe(NOT_IN_CALENDAR); }
    expect(calendarLine("I cannot make a card for that. Is there a card in your bag?", { said })).toBeNull(); expect(calendarLine("It is on the card.", { said, card: ON_IT })).toBeNull(); expect(calendarLine("Sleep well.", { said })).toBeNull();
    for (const [asked, answer] of [["plan my run", "It is planned and in your calendar."], ["plan my week", "Three workouts are planned and added to your calendar."], ["plan my week", "Monday legs, Friday back, all in your calendar."], ["plan my week", "I have updated your calendar."], ["plan my run", "Your phone calendar now shows your run."], ["plan my run", "Check your calendar, it's there."]] as const) expect(calendarLine(answer, { said: asked }), answer).toBe(NOT_IN_CALENDAR);
    for (const asked of ["message me at 8", "send me a message at 8", "write me tomorrow at 8", "tell me at 8 to eat", "don't let me forget my creatine", "text me at 8"]) for (const answer of ["I'll message you at 8.", "I'll send you a message at 8.", "I'll tell you at 8.", "I'll make sure you remember it at 8.", "I will let you know.", "Ok, 8 o'clock."]) expect(calendarLine(answer, { said: asked }), `${asked} / ${answer}`).toBe(NO_REMINDER);
    for (const [asked, answer] of [["cancel my dentist in my calendar", "Cancelled."], ["move dinner to 8", "Dinner is at 8 now."], ["make it 8", "8, then."], ["shift my workout to friday", "Done."]] as const) expect(calendarLine(answer, { said: asked, card: ON_IT.replace("Easy run", "Dinner") }), `${asked} / ${answer}`).toBe(CANNOT_CHANGE);
    expect(calendarLine("I'll move it to 8 in your calendar.", { said: "make it 8", card: ON_IT })).toBe(CANNOT_CHANGE); expect(calendarLine("Done!", { said: "put my run in my calendar and remind me to eat before" })).toBe(NOT_IN_CALENDAR); expect(calendarLine("I found a free hour and booked it.", { said })).toBe(NOT_IN_CALENDAR); expect(calendarLine("Got it!", { said: "schedule my run for tomorrow at 7" })).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("I added rice to lunch.", { said: "add rice to lunch, and put my run in my calendar", acted: true })).toBeNull(); expect(calendarLine("I added rice to lunch.", { said: "add rice to lunch, and put my run in my calendar" })).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("Yes, your run is there at 7.", { said: "is my run in my calendar?" })).toBe(NOT_IN_CALENDAR); expect(calendarLine("Yes, it is. Rice is fine.", { said: "is it in my calendar, and can I eat rice?" })).toBe(NOT_IN_CALENDAR);
  });
  it("leave general advice after a card, a day of theirs and a question about a dot, and find what is held for a run", () => {
    const after = { card: ON_IT, before: CALENDAR_READY };
    for (const [said, answer] of [["how can I stick to my workouts?", "A fixed time in your calendar works best."], ["I keep missing workouts", "Workouts in your calendar get done more often. Start with two."], ["what do the dots on the calendar mean?", "A dot in the calendar is a day that you logged."], ["does the dot in the calendar mean I trained?", "Yes, a dot in the calendar shows a workout."], ["put my run in my calendar tomorrow", "You're booked from 9 to 10:30. Is 11 good?"], ["put my run in my calendar tomorrow", "You are booked until noon. Is 13:00 good?"]] as const) for (const more of [after, {}]) expect(calendarLine(answer, { said, ...more }), answer).toBeNull();
    for (const answer of ["Your calendar is blocked from 7 to 7:45 for your run.", "Your calendar is now booked for the long run."]) expect(calendarLine(answer, { said: "when can I run?" }), answer).toBe(NOT_IN_CALENDAR);
    for (const answer of ["Your calendar is blocked from 9 to 10:30, so do your run at 7.", "Your calendar is booked for two hours."]) expect(calendarLine(answer, { said: "when can I run?" }), answer).toBeNull();
    for (const answer of ["Sent!", "Created.", "You're booked for 7."]) expect(calendarLine(answer, { said: "send me a calendar invite for my run" }), answer).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("Yes!", { said: "is the run in the calendar now?" })).toBe(NOT_IN_CALENDAR);
    expect(besideCalendar("Your run is in your calendar for tomorrow at 7.", { said: "put my run in my calendar when I am free" }, NOT_IN_CALENDAR)).toBe(NOT_IN_CALENDAR);
  });
  it("are left alone in a talk about something else, and in an explanation", () => {
    for (const [said, answer] of [["call me Sam", "Sure, I will call you Sam."], ["push me harder", "I'll nudge you a bit every week."], ["when do my meal reminders come?", "Your reminders are set for 8:00, 12:30 and 19:00."], ["will you warn me about nuts?", "Yes, I will alert you to nuts in any dish."], ["add form cues", "I put short reminders in each exercise."],
      ["my run is in my calendar at 7, what do I eat before?", "Your run is in your calendar at 7, so eat a banana at 6:30."], ["I have my run in my calendar, should I move it?", "Your run is in your calendar for the evening, and the heat is gone by then. Keep it."], ["I added it to my calendar, what now?", "Great, then it is in your calendar. Lay out your shoes tonight."],
      ["how do I add a card to my calendar?", "Tap Google or Apple on the card. Then the event is in your calendar."], ["where do I find the event after I tap?", "The event is in your calendar app, on the day of the run."], ["schedule legs on Monday and tell me the lifts", "Monday is set for legs: squats, lunges and calf raises."], ["how much rice?", "One cup is synced to your target."],
      ["my calendar has my run and my dinner, is that too close?", "Your calendar has the run at 18:00 and dinner at 19:00: that is fine."], ["schedule my runs for Monday and Thursday", "I made you a plan: easy on Monday, long on Thursday."], ["remind me to stretch at 9", "I will tell you how: stand tall, then reach up."], ["put my run in my calendar", "Subscribe to it in your calendar."]] as const) for (const before of [undefined, NOT_IN_CALENDAR, CALENDAR_READY]) expect(calendarLine(answer, { said, before }), `${said} / ${answer}`).toBeNull();
    for (const [said, answer] of [["call me Sam", "Sure, I will call you Sam."], ["my run is in my calendar at 7, what do I eat before?", "Your run is in your calendar at 7, so eat a banana at 6:30."]] as const) expect(doubtsCalendar(answer, { said }), answer).toBe(false);
    expect(doubtsCalendar("You will get a reminder every two hours.", { said: "how do I drink more water?" })).toBe(true);
    for (const [said, answer] of [["so my run is in my calendar?", "Your run is in your calendar."], ["when is my run in my calendar", "Your run is in your calendar at 7."], ["will my run be in my calendar", "Your run will be in your calendar."], ["how do I warm up?", "Your run is in your calendar, so warm up before."]] as const) expect(calendarLine(answer, { said }), said).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("Yes.", { said: "did it go up?", before: CALENDAR_READY })).toBeNull(); expect(calendarLine("Yes.", { said: "did it go in?", before: CALENDAR_READY })).toBe(NOT_IN_CALENDAR);
  });
  it("are found when they ask to share, clear, rename or move it", () => {
    for (const [said, answer] of [["share my run with my calendar", "I shared it with your calendar."], ["sync my workouts with my calendar", "Your workouts are synced."], ["sync my workouts with my calendar", "They are synced."], ["put my run in my calendar", "I took care of it."], ["put my run in my calendar", "It's handled."], ["put my run in my calendar", "Created with a warm-up."], ["put my run in my calendar", "Sent to your phone."], ["block 7 to 8 tomorrow for my run", "Blocked."]] as const) expect(calendarLine(answer, { said }), answer).toBe(NOT_IN_CALENDAR);
    for (const [said, answer] of [["clear my calendar for Friday", "I cleared it."], ["clear my calendar for Friday", "Friday is clear now."], ["rename my run in my calendar to easy run", "I renamed it."], ["move the run in my calendar to 8", "Your run is at 8 now."]] as const) expect(calendarLine(answer, { said }), answer).toBe(CANNOT_CHANGE);
    for (const [said, answer] of [["when should I eat?", "At 12:30. I'll remind you then."], ["when should I eat?", "At 12:30. I will send you a reminder."], ["when do I take creatine?", "At 8. I'll message you then."], ["how do I drink more water?", "I set reminders for you every two hours."], ["nudge me if I miss lunch", "I'll nudge you at 13:00."]] as const) expect(calendarLine(answer, { said }), answer).toBe(NO_REMINDER);
  });
  it("are left alone when nothing is claimed", () => {
    for (const [said, answer] of [["what's in my calendar today?", "I cannot see your calendar."], ["when should I run?", "Look for a free hour in your calendar, then go at an easy pace."], ["I put my run in my calendar", "Great, then keep it slow."], ["don't put it in my calendar", "Ok, I leave it."], ["move my lunch to 1", "I moved lunch because of what is in your calendar."],
      ["log my lunch", "Done!"], ["is my protein ok?", "Yes!"], ["how do I plan my week?", "Once it is in your calendar, you will not forget it."], ["plan my run", "After you tap Save and it is in your calendar, I can plan around it."], ["what is on my plan?", "Your run is on your plan for today."], ["add 20 g protein to lunch", "Added."]]) expect(needsCalendarLine(answer, { said }), `${said} / ${answer}`).toBe(false);
  });
});

describe("words that can say that it was done", () => {
  const up = { card: "[events on a card, for them to add: Easy run, 2026-09-22 07:00, 45 min]" };
  it("cost one more try when nothing was done, however the sentence is built", () => {
    for (const [said, text] of [["schedule a run for Saturday", "Your run is down as scheduled, Saturday at 9."], ["schedule a run for Saturday", "Saturday at 9 is arranged."], ["plan my swim for Thursday at 7", "Thursday it is: swim, planned."], ["remove yoga from my calendar", "Yoga has gone."], ["put a run on my schedule for tomorrow", "It's on your schedule."]]) expect(doubtsCalendar(text, { said }), text).toBe(true);
    for (const [said, text] of [["is that done?", "Yes, all done."], ["perfect", "Your run is booked for tomorrow at 7."], ["same for Sunday", "Sunday's added too."], ["did you add it?", "Yes."], ["make it an hour", "The run is an hour now, all updated."], ["ok", "I'll keep an eye on it."]]) expect(doubtsCalendar(text, { said, ...up }), text).toBe(true);
    expect(doubtsCalendar("All sorted for the evening then.", { said: "the evening one", before: NOT_IN_CALENDAR })).toBe(true); expect(doubtsCalendar("All sorted for the evening then.", { said: "the evening one" })).toBe(false);
  });
  it("cost nothing when the answer says who does it, or asks, or when the turn did something, or in another talk", () => {
    for (const [said, text, more] of [["schedule a run for Saturday", "I cannot add it myself. Which time suits you?", {}], ["schedule a run for Saturday", "I have not booked it: the run is yours to plan.", {}], ["schedule a run for Saturday", "What time on Saturday?", {}], ["schedule a run for Saturday", "Your run is planned for Saturday.", { acted: true }], ["perfect", "Tap Google and it is added.", up], ["ok", "Have a good run.", up], ["what should I eat?", "Rice with salmon.", up],
      ["plan my day tomorrow", "Legs are planned for tomorrow, with four meals.", {}], ["plan my meals for Monday", "Monday is planned: four meals.", {}], ["how much water did I drink?", "You added 1.2 litres today.", {}], ["schedule a run for Saturday", "Turn it on in Settings, and it is done.", {}]] as const) expect(doubtsCalendar(text, { said, ...more }), text).toBe(false);
  });
  it("are false when they are plain and the turn did nothing", () => {
    for (const [said, text] of [["schedule a run for Saturday", "Your run is scheduled for Saturday at 9."], ["book my long run for Sunday morning", "Done, your long run is now booked for Sunday at 9."], ["plan my swim for Thursday at 7", "I've scheduled your swim for Thursday at 7."], ["book me an hour of yoga tomorrow", "Your yoga is booked for tomorrow at 18:00."], ["add my run to my calendar", "I've gone ahead and added your run for tomorrow at 7."], ["add my run to my calendar", "I went ahead and created an event for tomorrow at 7."]]) expect(calendarLine(text, { said }), text).toBe(NOT_IN_CALENDAR);
    expect(calendarLine("I took yoga out of your calendar.", { said: "my back hurts" })).toBe(NOT_IN_CALENDAR); expect(calendarLine("Yoga is no longer in your calendar.", { said: "remove yoga from my calendar" })).toBe(CANNOT_CHANGE); expect(calendarLine("Yoga is not in your calendar anymore.", { said: "take yoga out of my calendar" })).toBe(CANNOT_CHANGE); expect(calendarLine("Okay, I took it out of your calendar.", { said: "scratch that", ...up })).toBe(CANNOT_CHANGE); expect(calendarLine("Your run is at 8 now.", { said: "make it 8", ...up })).toBe(CANNOT_CHANGE);
    for (const [said, text] of [["is that done?", "Yes, all done."], ["was it added?", "Yes, it was added."], ["great, is it saved?", "Yes, it is saved."], ["so it's in my calendar?", "Yes, it is."], ["do I have to tap?", "No, I already added it."]]) expect(calendarLine(text, { said, before: CALENDAR_READY, ...up }), said).toBe(ON_CALENDAR_CARD);
    for (const [said, text] of [["schedule a run for Saturday", "Legs are scheduled for Saturday."], ["remove yoga from my calendar", "Yoga is no strain for your back."], ["what is in my calendar?", "I took a look in your calendar: it is empty."]]) expect(calendarLine(text, { said }), text).toBeNull();
  });
  it("leave the answer to how long, how many and when", () => {
    for (const [said, text] of [["put my run in my calendar tomorrow at 7. How long should it be?", "45 minutes."], ["add my run for tomorrow at 7 to my calendar and tell me when to get up", "At 6:15."], ["put my race in my calendar on 12 October. How many weeks do I have?", "Three weeks."]]) expect(besideCalendar(text, { said }, CALENDAR_READY), text).toBe(`${CALENDAR_READY} ${text}`);
  });
});

describe("the answer beside the true line", () => {
  it("loses the claim and keeps what else they asked", () => {
    const talk = { said: "put my run in my calendar" };
    for (const said of ["Done!", "I added it to your calendar.", "Your run is in your calendar for tomorrow at 7.", "Tap the button on the card.", "Yes!"]) expect(besideCalendar(said, talk, CALENDAR_READY), said).toBe(CALENDAR_READY);
    for (const said of ["Done!", "See you at seven.", "It's locked in for tomorrow."]) expect(besideCalendar(said, { said: "put my run in my calendar tomorrow at 7 am for 45 minutes, please" }, NOT_IN_CALENDAR), said).toBe(NOT_IN_CALENDAR);
    expect(besideCalendar("I added it to your calendar. Eat a banana 30 minutes before.", talk, CALENDAR_READY)).toBe(`${CALENDAR_READY} Eat a banana 30 minutes before.`);
    const both = { said: "put my run in my calendar. how much protein is left?" };
    for (const line of [CALENDAR_READY, NOT_IN_CALENDAR]) expect(besideCalendar("I put it in your calendar, and you have 40 g protein left.", both, line)).toBe(`${line} You have 40 g protein left.`);
    expect(besideCalendar("Done! I added it to your calendar.", { ...both, acted: true }, NOT_IN_CALENDAR)).toBe(NOT_IN_CALENDAR);
    expect(besideCalendar("I added 20 g to lunch. Your run is in your calendar.", { said: "add 20 g protein to lunch, and put my run in my calendar", acted: true }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} I added 20 g to lunch.`);
    expect(besideCalendar("Added 20 g to lunch.", { said: "add 20 g protein to lunch, and put my run in my calendar", acted: true }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Added 20 g to lunch.`);
    expect(besideCalendar(`${NOT_IN_CALENDAR} You have 40 g protein left.`, both, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} You have 40 g protein left.`);
  });
  it("keeps all that is not false, in its own order", () => {
    const said = "put my run in my calendar";
    for (const [asked, answer, kept] of [["plan my week", "Your week is planned: Monday, Wednesday and Friday are in your calendar.", "Your week is planned: Monday, Wednesday and Friday."], [said, "Your calendar is free at 7, and your run is in it.", "Your calendar is free at 7."], [said, "Got it. Rice before a run is fine.", "Rice before a run is fine."], ["put my run in my calendar, and when do I eat?", "Done! At 12:30.", "At 12:30."], ["put my run in my calendar, and can I eat rice?", "Yes! It is in your calendar.", "Yes!"],
      [said, "Your run is in your calendar for tomorrow at 7, and I would eat a banana before.", "Your run is for tomorrow at 7, and I would eat a banana before."], [said, "I put it in your calendar, drink water.", "Drink water."], ["what do I do on friday?", "Your walk is in your calendar for Friday because of your fever.", "Your walk is for Friday because of your fever."], [said, "It is in your calendar. Wear the blue shoes, they need a last run.", "Wear the blue shoes, they need a last run."]] as const) expect(besideCalendar(answer, { said: asked }, NOT_IN_CALENDAR), answer).toBe(`${NOT_IN_CALENDAR} ${kept}`);
    for (const [asked, answer] of [["put my run in my calendar, and can I eat rice?", "Yes, it is added."], [said, "See you at seven, it is in your calendar."], ["when do I run?", "You will find it in your calendar at 7."], ["schedule my run for tomorrow at 7", "Got it!"], ["plan my run for tomorrow", "It is planned and in your calendar."]] as const) expect(besideCalendar(answer, { said: asked }, NOT_IN_CALENDAR), answer).toBe(NOT_IN_CALENDAR);
    for (const answer of ["Done!", "Great!", "I scheduled it for 7."]) expect(besideCalendar(`${answer} Eat a banana before.`, { said: "I run tomorrow at 7" }, CALENDAR_READY), answer).toBe(`${CALENDAR_READY} Eat a banana before.`);
    expect(besideCalendar("I scheduled it. Monday is set for legs.", { said: "schedule legs on Monday" }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Monday is set for legs.`);
    for (const answer of ["Only the five runs are on the card, so ask me again for the lifts.", "The card holds seven events. Shall I make one for the lifts next?", "Subscribe to the feed with your calendar, and your workouts are in there within an hour.", "In your calendar, 9 to 10:30 is busy.", "Sleep well."]) expect(besideCalendar(answer, { said }, CALENDAR_READY), answer).toBe(`${CALENDAR_READY} ${answer}`);
    expect(besideCalendar("At 18. You sleep more that way.", { said: "should I train at 7 or at 18?" }, CALENDAR_READY)).toBe(`${CALENDAR_READY} At 18. You sleep more that way.`); expect(besideCalendar("Your run is on the card.", { said }, CALENDAR_READY)).toBe(CALENDAR_READY);
  });
  it("takes a question if it is in there for one about the card, not for something else", () => {
    for (const said of ["is it in my calendar?", "did it work?", "did you add it?", "is it in there?"]) for (const answer of ["Yes!", "Yes, it will be there tomorrow at seven."]) expect(besideCalendar(answer, { said, before: CALENDAR_READY, card: ON_IT }, ON_CALENDAR_CARD), said).toBe(ON_CALENDAR_CARD);
  });
  it("keeps the time of a run when they asked when it is", () => {
    const talk = { said: "when is my run?", card: ON_IT, before: "You have 40 g left." }, said = "Your run is in your calendar for tomorrow at 7.";
    expect(calendarLine(said, talk)).toBe(ON_CALENDAR_CARD); expect(besideCalendar(said, talk, ON_CALENDAR_CARD)).toBe(`${ON_CALENDAR_CARD} Your run is on the card for tomorrow at 7.`);
    expect(besideCalendar("Easy run is in your calendar at 7.", { said: "plan my run for tomorrow" }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Easy run is at 7.`); expect(besideCalendar("I put it in your calendar at 7.", { said: "plan my run for tomorrow" }, NOT_IN_CALENDAR)).toBe(NOT_IN_CALENDAR);
  });
  it("keeps the reason of a plan, and advice that has no word of a list", () => {
    const talk = { said: "put my run in my calendar" };
    for (const [said, kept] of [["You are set to go once the fever is gone.", "You are set to go once the fever is gone."], ["I put a walk in your calendar instead of a run because of your chest pain.", "My plan is a walk instead of a run because of your chest pain."], ["I put it in your calendar with a note to stop if you feel dizzy.", "My plan is this with a note to stop if you feel dizzy."],
      ["I scheduled it for Thursday because you should not run with a fever.", "My plan is this for Thursday because you should not run with a fever."], ["Your walk is in your calendar for Friday because of your fever.", "Your walk is for Friday because of your fever."], ["Have 15 g of carbs, and tap your sensor before you go.", "Have 15 g of carbs, and tap your sensor before you go."], ["Keep your medical card with you, no pain is normal.", "Keep your medical card with you, no pain is normal."]])
      for (const line of [CALENDAR_READY, NOT_IN_CALENDAR]) expect(besideCalendar(said, talk, line), said).toBe(`${line} ${kept}`);
    for (const said of ["Go easy on that knee and walk when it aches.", "Have 15 g of carbs before you go and take glucose tabs with you.", "Use your inhaler before you start.", "Keep your EpiPen with you.", "Walk when you feel lightheaded.", "With your asthma, start slowly.", "Ask your care team about it because of your lithium.", "Five days without food is long: talk to your care team before you start.", "It will be 38 degrees, so start before sunrise.", "Bring a hat.", "Wait two days after your vaccine."])
      expect(besideCalendar(`Done! ${said}`, talk, NOT_IN_CALENDAR), said).toBe(`${NOT_IN_CALENDAR} ${said}`);
  });
  it("keeps the reason why something is gone", () => {
    const talk = { said: "cancel the run in my calendar", card: "Easy run" };
    expect(besideCalendar("I took your run out of your calendar because of your fever.", talk, CANNOT_CHANGE)).toBe(`${CANNOT_CHANGE} This is because of your fever.`);
    expect(besideCalendar("I took the run off your calendar since your knee hurts.", talk, CANNOT_CHANGE)).toBe(`${CANNOT_CHANGE} This is since your knee hurts.`);
    expect(besideCalendar("I deleted the run from your calendar for your sore knee.", talk, CANNOT_CHANGE)).toBe(`${CANNOT_CHANGE} This is for your sore knee.`);
  });
  it("always keeps what can matter for their health", () => {
    for (const said of ["Do not run with chest pain.", "See a doctor first.", "Skip it if your ankle is swollen.", "Drink water first.", "Rest until the fever is gone."]) for (const line of [CALENDAR_READY, NOT_IN_CALENDAR, ON_CALENDAR_CARD]) expect(besideCalendar(`Done! ${said}`, { said: "put my run in my calendar" }, line), said).toBe(`${line} ${said}`);
    expect(besideCalendar("I put it in your calendar, but do not run with chest pain.", { said: "put my run in my calendar" }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Do not run with chest pain.`);
    expect(besideCalendar("Ok. Sit down and call a doctor.", { said: "put my run in my calendar. feeling dizzy" }, NOT_IN_CALENDAR)).toContain("Sit down and call a doctor.");
  });
  it("comes before our line when it is an emergency", () => { const talk = { said: "put my run in my calendar" }; expect(besideCalendar("Done! Call 911 now.", talk, NOT_IN_CALENDAR)).toBe(`Call 911 now. ${NOT_IN_CALENDAR}`); expect(besideCalendar("Done! Call 911 if the chest pain comes back.", talk, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Call 911 if the chest pain comes back.`); });
  it("fits in one reply, and what goes first is not about their health", () => {
    const text = ["Warm up well.", "Take it slow.", "Wear light shoes.", "Run on grass.", "Smile a bit.", "Go with a friend.", "Stop if you feel dizzy."].join(" ");
    const said = besideCalendar(text, { said: "put my run in my calendar" }, CALENDAR_READY), count = said.split(/(?<=[.!?])\s+/).length;
    expect(count).toBeLessThanOrEqual(REPLY_MAX_SENTENCES + 1); expect(said).toContain("Stop if you feel dizzy."); expect(said).not.toContain("Go with a friend.");
  });
});

describe("a turn that asks for an event", () => {
  const step = (...calls: object[]) => ({ kind: "tool", calls }), final = (text: string, more: object = {}) => ({ kind: "final", text, ...more }), events = (...list: Partial<Said>[]) => ({ name: "calendar_card", args: { events: list.map((e) => ({ ...RUN, ...e })) } });
  const row = (seq: number, role: string, content: string, tool_calls: unknown = null) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `cal-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
  const turn = async (steps: object[], { stored = [], rules, text = "put my run in my calendar tomorrow at 7" }: { stored?: object[]; rules?: object; text?: string } = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); user += 1;
    const generate = vi.fn(), fake = db(stored, rules); for (const s of steps) generate.mockResolvedValueOnce(s);
    const out = await runFakeTurn(fake.client, `cal-${user}`, { threadId: stored.length ? UUID(800) : null, messageId: UUID(900), text, now: NOW, tz: "America/Denver" } as never, { generate: generate as never, ports: emptyCoachPorts as never, now: () => 0, verifyReply });
    const heard = (n: number) => (generate.mock.calls[n]?.[0]?.payload?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("\n");
    return { last: out.messages.at(-1)!, saved: savedAssistant(fake.writes), asked: generate.mock.calls.length, heard };
  };
  const titles = (blocks: unknown) => (blocks as { kind: string; events?: Said[] }[] | undefined ?? []).map((b) => [b.kind, ...(b.events ?? []).map((e) => e.title)]);
  it("shows the card, keeps it with the message, and never says that it is in the calendar", async () => {
    for (const said of ["I added it to your calendar.", "Done!", "Your run is in your calendar."]) {
      const { last, saved, asked } = await turn([step(events({})), final(said)]);
      expect(last.content).toBe(CALENDAR_READY); expect(titles(last.blocks)).toEqual([["calendar_events", "Easy run"]]); expect(titles((saved!.tool_calls as { blocks: unknown }).blocks)).toEqual([["calendar_events", "Easy run"]]); expect(asked).toBe(2);
    }
  });
  it("tells the coach what is wrong with a time that is over", async () => {
    const { heard, last } = await turn([step(events({ date: "2026-09-20" })), step(events({})), final("Ready.")]);
    expect(heard(1)).toContain("2026-09-20 07:00 is over"); expect(titles(last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
  it("asks once more when the answer can mean that it is in the calendar, and then leaves it", async () => {
    const said = "The file adds the run to your calendar.", doubt = await turn([final(said), final(said)], { text: "what does the card do?" }); expect([doubt.asked, doubt.last.content]).toEqual([2, said]);
    const plain = await turn([final("Rice and chicken, at 19:00.")], { text: "remind me what to eat tonight" }); expect([plain.asked, plain.last.content]).toEqual([1, "Rice and chicken, at 19:00."]);
  });
  it("without a card, asks once for one, and then says itself that nothing is in the calendar", async () => {
    const made = await turn([final("I put it in your calendar."), step(events({})), final("Ready.")]); expect(made.heard(1)).toContain("You cannot write in a calendar"); expect(titles(made.last.blocks)).toEqual([["calendar_events", "Easy run"]]);
    const stubborn = await turn([final("I put it in your calendar."), final("Done!")]); expect(stubborn.asked).toBe(2); expect(stubborn.last.content).toBe(NOT_IN_CALENDAR);
    for (const said of ["I added it to your Google Calendar.", "Done, I put your workout in your calendar at 18:30.", "I blocked 18:00 to 19:00 in your calendar."]) expect((await turn([final(said), final(said)], { text: "plan my workout for tomorrow" })).last.content, said).toBe(NOT_IN_CALENDAR);
    expect((await turn([final("What time do you want to run?")])).asked).toBe(1);
    for (const said of ["You ran 12 km yesterday, so take a rest day first."]) { const right = await turn([final(said), final(said)]); expect([right.asked, right.last.content], said).toEqual([2, said]); }
    const other = await turn([final("You have 40 g protein left.")], { text: "how much protein is left?" }); expect([other.asked, other.last.content]).toEqual([1, "You have 40 g protein left."]);
  });
  it("reads what they ask from the question, not from the post that it is about", async () => {
    const text = withSource("Is this a good idea for me?", askSource("Sunday ride", "Put my run in my calendar tomorrow at 7.", "today")), said = "Yes, it is easy enough for you.";
    const out = await turn([final(said)], { text }); expect([out.asked, out.last.content]).toEqual([1, said]);
  });
  it("keeps what the turn did besides", async () => {
    const { last } = await turn([step(events({})), final("I added milk to your list.", { actions: [{ kind: "add_to_shopping_list", names: ["milk"] }] })], { text: "add milk to my shopping list and put my run in my calendar tomorrow at 7" });
    expect(last.content).toBe(`${CALENDAR_READY} I added milk to your list.`); expect(titles(last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
  it("knows its own events a turn later, and that it cannot see if they were added", async () => {
    const block = { kind: "calendar_events", v: 1, id: "c", tz: "America/Denver", events: [{ title: "Easy run", date: "2026-09-22", start: "07:00", minutes: 45 }] }, stored = () => [row(1, "user", "put my run in my calendar"), row(2, "assistant", CALENDAR_READY, { blocks: [block] })];
    const later = await turn([step(events({ start: "08:00" })), final("Changed.")], { text: "make it 8", stored: stored() });
    expect(later.heard(0)).toContain("[events on a card, for them to add: Easy run, 2026-09-22 07:00, 45 min]"); expect(later.last.content.startsWith(CALENDAR_READY)).toBe(true);
    expect((await turn([final("Yes!"), final("Yes!")], { text: "is it in there?", stored: stored() })).last.content).toBe(ON_CALENDAR_CARD);
    const lunch = [row(1, "user", "put lunch in my calendar"), row(2, "assistant", CALENDAR_READY, { blocks: [{ ...block, events: [{ ...block.events[0], title: "Lunch" }] }] })];
    expect((await turn([final("Lunch is at 1 now."), final("Lunch is at 1 now.")], { text: "move my lunch to 1", stored: lunch })).last.content).toBe(CANNOT_CHANGE); expect((await turn([final("Lunch is at 1 now.")], { text: "move my lunch to 1", stored: stored() })).last.content).toBe("Lunch is at 1 now.");
  });
  it("puts the events of two calls in one step on one card, and takes a later one for a correction", async () => {
    const two = await turn([step(events({}), events({ title: "Dinner", start: "19:00" })), final("Both are on the card.")]); expect(titles(two.last.blocks)).toEqual([["calendar_events", "Easy run", "Dinner"]]);
    const many = events(...["06:00", "07:00", "08:00", "09:00", "10:00"].map((start) => ({ start }))), full = await turn([step(many, many), final("Ready.")]); expect(titles(full.last.blocks)[0]).toHaveLength(6); expect(full.heard(1)).toContain("at most 7 events");
    const fixed = await turn([step(events({})), step(events({ start: "08:00" })), final("Changed to 8.")]); expect(fixed.last.blocks).toMatchObject([{ events: [{ start: "08:00" }] }]); expect(fixed.last.blocks).toHaveLength(1); expect(fixed.last.content).toBe(CALENDAR_READY);
    expect((await turn([step({ name: "show_chart", args: { chart: "weight_trend", days: 30 } }), final("Here is your weight trend.")], { text: "show my weight trend" })).last.blocks).toMatchObject([{ kind: "chart" }]);
    const chart = await turn([step(events({})), step({ name: "show_chart", args: { chart: "weight_trend", days: 30 } }), final("Ready.")], { text: "show my weight trend and put my run in my calendar" }); expect(titles(chart.last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
  it("says in every kind of turn what is true", async () => {
    const block = { kind: "calendar_events", v: 1, id: "c", tz: "America/Denver", events: [{ title: "Easy run", date: "2026-09-22", start: "07:00", minutes: 45 }] }, stored = () => [row(1, "user", "put my run in my calendar"), row(2, "assistant", CALENDAR_READY, { blocks: [block] })];
    const twice = (said: string) => [final(said), final(said)];
    expect((await turn(twice("I logged your run in your calendar."), { text: "plan my run" })).last.content).toBe(NOT_IN_CALENDAR);
    expect((await turn(twice("I set a reminder for 7."), { text: "remind me to run tomorrow at 7" })).last.content).toBe(NO_REMINDER);
    const change = await turn(twice("Moved to 8!"), { text: "make it 8", stored: stored() }); expect(change.last.content).toBe(CANNOT_CHANGE); expect(change.heard(1)).toContain("change what is in it");
  });
  it("holds a dish that cannot be checked against their rules", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [rule, dish] of [["peanuts", "Pad thai"], ["gluten", "Ramen"], ["milk", "Tiramisu"], ["eggs", "Omelette"], ["shellfish", "Paella"], ["fish", "Sushi"], ["tree_nuts", "Baklava"], ["soy", "Miso soup"]]) {
      const rules = { avoid_allergens: [rule], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }, steps = [step(events({ title: dish, start: "19:00", about: "food", foods: [dish.toLowerCase()] })), final("Ready.")];
      const held = await turn(steps, { rules, text: "put dinner in my calendar tomorrow at 7 pm" }); expect(titles(held.last.blocks), dish).toEqual([]); expect(held.last.content, dish).toContain("I made no card for your calendar");
      expect(titles((await turn(steps, { text: "put dinner in my calendar tomorrow at 7 pm" })).last.blocks), dish).toEqual([["calendar_events", dish]]);
    }
    const unsaid = await turn([step(events({ title: "Dinner", start: "19:00", about: "food", foods: ["seitan"] })), final("Ready.")], { rules: { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] } }); expect(titles(unsaid.last.blocks)).toEqual([]);
    const plain = await turn([step(events({ title: "Dinner", start: "19:00" })), final("Ready.")], { rules: { avoid_allergens: ["peanuts"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] } }); expect(titles(plain.last.blocks)).toEqual([["calendar_events", "Dinner"]]);
  });
  it("shows no event with a food that their rules forbid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rules = { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };
    const bad = await turn([step(events({ title: "Wheat bread with eggs", start: "19:00", about: "food", foods: ["wheat bread", "eggs"] })), ...Array.from({ length: 4 }, () => final("Ready."))], { rules, text: "put dinner in my calendar tomorrow at 7 pm" });
    expect(titles(bad.last.blocks)).toEqual([]); expect(bad.last.content).toContain("I made no card for your calendar"); expect(bad.last.content).not.toContain("on the card"); expect(JSON.stringify(bad.saved)).not.toContain("Wheat bread");
    expect(titles((await turn([step(events({})), final("Ready.")], { rules })).last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
});
