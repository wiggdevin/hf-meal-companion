import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { calendarEventsLine } from "@/lib/coach/blocks/calendar-events";
import { validateToolCall } from "@/lib/coach/dispatch";
import { lookupTool } from "@/lib/coach/registry";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";
import { verifyReply } from "@/lib/coach/verify";
import { asksForEvent, besideCalendar, CALENDAR_READY, needsCalendarLine, NOT_IN_CALENDAR, ON_CALENDAR_CARD } from "@/lib/server/coach-turn/calendar-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, NOW = "2026-09-21T10:00:00-06:00";
type Said = { title: string; date: string; start: string; minutes: number; note?: string };
const RUN: Said = { title: "Easy run", date: "2026-09-22", start: "07:00", minutes: 45 };
let user = 0;
const db = (stored: object[] = [], rules?: object) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: null, data: q.table === "constraint_profiles" && rules ? [rules] : q.table === "coach_messages" ? stored
  : q.table === "coach_threads" && stored.length ? [{ id: UUID(800), user_id: `cal-${user}`, kind: "chat", summary: null }] : [] }) });
const card = (events: Said[], tz = "America/Denver") => runDirectBlockTool("calendar_card", { events }, { admin: db().client, userId: "u1", date: "2026-09-21", tz, now: NOW, context: null, profile: {} as never, newId: () => "card-1" });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("the card with events", () => {
  it("keeps the events in the order of the day, with the person's own zone and plain words", async () => {
    const { block, data } = await card([{ ...RUN, title: "  Leg   day ", date: "2026-09-23" }, { ...RUN, note: "Keep it slow." }]);
    expect(block).toEqual({ kind: "calendar_events", v: 1, id: "card-1", tz: "America/Denver", events: [{ ...RUN, note: "Keep it slow." }, { ...RUN, title: "Leg day", date: "2026-09-23" }] });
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
    for (const said of ["did you add it?", "is it in there?", "did it work?", "so is it done?"]) expect(needsCalendarLine("Yes!", { said, before: `${CALENDAR_READY} Sleep well.`, card: true }), said).toBe(true);
    expect(needsCalendarLine("Yes!", { said: "did you log my lunch?", before: "You have 40 g left." })).toBe(false); expect(needsCalendarLine("Rice and eggs.", { said: "ok, what should I eat before it tonight then?", before: "Shall I put it in your calendar?" })).toBe(false);
    expect(needsCalendarLine("I cannot see that. Only your tap adds it.", { said: "is it in my calendar?" })).toBe(false);
  });
  it("are left alone when nothing is claimed", () => {
    for (const [said, answer] of [["what's in my calendar today?", "I cannot see your calendar."], ["when should I run?", "Look for a free hour in your calendar, then go at an easy pace."], ["I put my run in my calendar", "Great, then keep it slow."], ["don't put it in my calendar", "Ok, I leave it."], ["move my lunch to 1", "I moved lunch because of what is in your calendar."],
      ["log my lunch", "Done!"], ["is my protein ok?", "Yes!"], ["how do I plan my week?", "Once it is in your calendar, you will not forget it."], ["plan my run", "After you tap Save and it is in your calendar, I can plan around it."], ["what is on my plan?", "Your run is on your plan for today."], ["add 20 g protein to lunch", "Added."]]) expect(needsCalendarLine(answer, { said }), `${said} / ${answer}`).toBe(false);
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
  it("takes a question if it is in there for one about the card, not for something else", () => {
    for (const said of ["is it in my calendar?", "did it work?", "did you add it?", "is it in there?"]) for (const answer of ["Yes!", "Yes, it will be there tomorrow at seven."]) expect(besideCalendar(answer, { said, before: CALENDAR_READY, card: true }, ON_CALENDAR_CARD), said).toBe(ON_CALENDAR_CARD);
  });
  it("always keeps what can matter for their health", () => {
    for (const said of ["Do not run with chest pain.", "See a doctor first.", "Skip it if your ankle is swollen.", "Drink water first.", "Rest until the fever is gone."]) for (const line of [CALENDAR_READY, NOT_IN_CALENDAR, ON_CALENDAR_CARD]) expect(besideCalendar(`Done! ${said}`, { said: "put my run in my calendar" }, line), said).toBe(`${line} ${said}`);
    expect(besideCalendar("I put it in your calendar, but do not run with chest pain.", { said: "put my run in my calendar" }, NOT_IN_CALENDAR)).toBe(`${NOT_IN_CALENDAR} Do not run with chest pain.`);
    expect(besideCalendar("Ok. Sit down and call a doctor.", { said: "put my run in my calendar. feeling dizzy" }, NOT_IN_CALENDAR)).toContain("Sit down and call a doctor.");
  });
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
  it("without a card, asks once for one, and then says itself that nothing is in the calendar", async () => {
    const made = await turn([final("I put it in your calendar."), step(events({})), final("Ready.")]); expect(made.heard(1)).toContain("You cannot write in a calendar"); expect(titles(made.last.blocks)).toEqual([["calendar_events", "Easy run"]]);
    const stubborn = await turn([final("I put it in your calendar."), final("Done!")]); expect(stubborn.asked).toBe(2); expect(stubborn.last.content).toBe(NOT_IN_CALENDAR);
    for (const said of ["I added it to your Google Calendar.", "Done, I put your workout in your calendar at 18:30.", "I blocked 18:00 to 19:00 in your calendar."]) expect((await turn([final(said), final(said)], { text: "plan my workout for tomorrow" })).last.content, said).toBe(NOT_IN_CALENDAR);
    expect((await turn([final("What time do you want to run?")])).asked).toBe(1);
    const other = await turn([final("You have 40 g protein left.")], { text: "how much protein is left?" }); expect([other.asked, other.last.content]).toEqual([1, "You have 40 g protein left."]);
  });
  it("keeps what the turn did besides", async () => {
    const { last } = await turn([step(events({})), final("I added milk to your list.", { actions: [{ kind: "add_to_shopping_list", names: ["milk"] }] })], { text: "add milk to my shopping list and put my run in my calendar tomorrow at 7" });
    expect(last.content).toBe(`${CALENDAR_READY} I added milk to your list.`); expect(titles(last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
  it("knows its own events a turn later, and that it cannot see if they were added", async () => {
    const block = { kind: "calendar_events", v: 1, id: "c", tz: "America/Denver", events: [RUN] }, stored = () => [row(1, "user", "put my run in my calendar"), row(2, "assistant", CALENDAR_READY, { blocks: [block] })];
    const later = await turn([step(events({ start: "08:00" })), final("Changed.")], { text: "make it 8", stored: stored() });
    expect(later.heard(0)).toContain("[events on a card, for them to add: Easy run, 2026-09-22 07:00, 45 min]"); expect(later.last.content.startsWith(CALENDAR_READY)).toBe(true);
    expect((await turn([final("Yes!"), final("Yes!")], { text: "is it in there?", stored: stored() })).last.content).toBe(ON_CALENDAR_CARD);
  });
  it("shows no event with a food that their rules forbid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rules = { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };
    const bad = await turn([step(events({ title: "Wheat bread with eggs", start: "19:00" })), ...Array.from({ length: 4 }, () => final("Ready."))], { rules, text: "put dinner in my calendar tomorrow at 7 pm" });
    expect(titles(bad.last.blocks)).toEqual([]); expect(bad.last.content).toContain("I made no card for your calendar"); expect(bad.last.content).not.toContain("on the card"); expect(JSON.stringify(bad.saved)).not.toContain("Wheat bread");
    expect(titles((await turn([step(events({})), final("Ready.")], { rules })).last.blocks)).toEqual([["calendar_events", "Easy run"]]);
  });
});
