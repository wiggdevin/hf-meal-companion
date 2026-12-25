import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarGuidance, calendarState, toolsFor } from "@/lib/coach/calendar";
import { COACH_REGISTRY } from "@/lib/coach/registry";
import { HttpError } from "@/lib/server/auth";
import { verifyReply } from "@/lib/coach/verify";
import { calendarLine, CALENDAR_READY, NOT_IN_CALENDAR } from "@/lib/server/coach-turn/calendar-claim";
import { claimsFree, doubtsFree, withoutFree, type FreeTalk } from "@/lib/server/coach-turn/free-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAYS = { calendar: "main calendar only", zone: "America/Denver", days: [{ date: "2026-09-20", weekday: "Sunday", busy: ["09:00-10:30"] }] };
const FINAL = { kind: "final", text: "Train at 11:00, after your busy morning.", actions: [] };
const call = (from = "2026-09-20", to = from) => ({ kind: "tool", calls: [{ name: "get_busy_times", args: { from, to } }] });
const THREAD = "3f1b1a2c-0000-4000-8000-000000000800"; let n = 0;
/** One turn, and what the model was given each time that it was asked. */
async function turn(row: { lost_at: string | null } | null, answers: unknown[], { busyTimes = vi.fn(async () => DAYS as unknown), readErrors = {}, text = "When can I train tomorrow?", stored = [] }: { text?: string; stored?: [string, string][]; busyTimes?: ReturnType<typeof vi.fn<(userId: string, days: { from: string; to: string }) => Promise<unknown>>>; readErrors?: Record<string, { message: string }> } = {}) {
  const user = `u-calendar-${++n}`, given: string[] = [], db = makeFakeDb({ readErrors, tables: { coach_threads: stored.length ? [{ id: THREAD, user_id: user, kind: "chat", summary: null }] : [], coach_messages: stored.map(([role, content], seq) => ({ id: `3f1b1a2c-0000-4000-8000-0000000007${seq + 10}`, thread_id: THREAD, user_id: user, seq: seq + 1, role, content, tool_calls: null, deflected: false, created_at: "2026-09-19T15:00:00Z" })), calendar_connections: [{ user_id: "somebody-else", lost_at: null }, ...(row ? [{ user_id: user, ...row }] : [])] } });
  const generate = vi.fn(async (transcript: unknown) => { given[given.length] = JSON.stringify(transcript); return answers[given.length - 1]; });
  const done = await runFakeTurn(db.client, user, { threadId: stored.length ? THREAD : null, messageId: `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, text, now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" },
    { generate: generate as never, ports: { ...emptyCoachPorts, busyTimes } as never, now: () => 0, verifyReply });
  return { user, given, busyTimes, reply: done.messages.at(-1)?.content };
}

beforeEach(() => { for (const [k, v] of Object.entries({ COACH_ENABLED: "1", TYPESAFE_API_KEY: "", HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "c", GOOGLE_CALENDAR_CLIENT_SECRET: "s", GOOGLE_CALENDAR_REDIRECT_URI: "https://app.test/api/calendar/callback" })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("busy times and the calendar card in one turn", () => {
  const card = { kind: "tool", calls: [{ name: "calendar_card", args: { events: [{ title: "Easy run", date: "2026-09-20", start: "11:00", minutes: 45, foods: [], about: "training" }] } }] };
  const final = (text: string) => ({ kind: "final", text, actions: [] }), BUSY = ["Your calendar shows a block from 9 to 10:30, so train at 11.", "You have something in your calendar from 9 to 10:30, so 11 works.", "There's a meeting in your calendar until 10:30. Go at 11.", "Your calendar has one event, 9 to 10:30. Train at 11.", "I looked in your calendar: you are free after 10:30."];
  it("keeps what the calendar shows, with and without the card", async () => {
    for (const said of BUSY) { expect((await turn({ lost_at: null }, [call(), final(said)])).reply).toBe(said); expect((await turn({ lost_at: null }, [call(), card, final(said)])).reply).toBe(`${CALENDAR_READY} ${said}`); }
  });
  it("does not take an event of ours for theirs", async () => {
    for (const said of ["The event is in your calendar.", "Open your calendar: the event is in there."]) expect((await turn({ lost_at: null }, [call(), final(said), final(said)], { text: "Plan my run" })).reply, said).toMatch(/^I have not put anything in your calendar(?!.*event)/);
  });
  it("says that it did not look, and nothing about an event that nobody asked for", async () => {
    for (const said of BUSY) { const { reply } = await turn({ lost_at: null }, [final(said), final(said)]); expect(reply, said).toMatch(/^I could not see your calendar just now/); expect(reply).not.toMatch(/put anything|9 to 10/); }
    expect((await turn(null, [final(BUSY[2]), final(BUSY[2])])).reply).toBe("I cannot see your calendar until you connect it in Settings. Go at 11.");
    expect((await turn({ lost_at: null }, [final("A fixed block in your calendar helps you train."), final("A fixed block in your calendar helps you train.")], { text: "How do I stick to it?" })).reply).toBe("A fixed block in your calendar helps you train.");
  });
  it("tells what is held for a run of ours from what they have themselves", () => {
    const said = "When can I run tomorrow?";
    for (const ours of ["Your calendar has a block for your run from 7 to 7:45.", "A block for your run is in your calendar at 7.", "An event for your run is in your calendar.", "One event in your calendar is your run at 7.", "An event is now in your calendar.", "Two events are in your calendar: your run at 7 and a meeting at 9.", "Your calendar shows a block from 9 to 10:30 and your run at 7."]) expect(calendarLine(ours, { said }), ours).toBe(NOT_IN_CALENDAR);
    for (const theirs of ["The first event in your calendar is at 9, so 7 is fine.", "Your calendar already has something from 9 to 10:30, so 7 is best.", "The block in your calendar is from 9 to 10:30.", "Tomorrow has one block in your calendar, 9 to 10:30.", "Your calendar shows a block from 9 to 10:30 right before your run.", "There is a block in your calendar around lunch, so eat at 13:00.", "Your calendar has a free block for your run at 7.", "Your calendar has one block, so your run fits at 7.", "Your calendar shows a block from 9 to 10:30 and your run is at 7."]) for (const asked of [said, "Put my run in my calendar when I am free"]) expect(calendarLine(theirs, { said: asked }), theirs).toBeNull();
    for (const theirs of ["Your calendar has an hour for your run at 7.", "A block for your run in your calendar helps you stick to it."]) expect(calendarLine(theirs, { said }), theirs).toBeNull();
  });
  it("still says that nothing is in there yet", async () => {
    const text = "Put my run in my calendar tomorrow when I am free";
    for (const [said, rest] of [["Your calendar has your run at 11 now.", ""], ["You are busy from 9 to 10:30, so I put your run in your calendar at 11.", " You are busy from 9 to 10:30."], ["Your calendar is free after 10:30, and your run is in it.", " Your calendar is free after 10:30."], ["The event is in your calendar for 11.", ""], ["A block for your run is in your calendar at 11.", ""], ["You will find the event in your calendar.", ""], ["Your calendar shows a block from 9 to 10:30 and your run at 11.", " Your calendar shows a block from 9 to 10:30."]] as const) {
      expect((await turn({ lost_at: null }, [call(), final(said), final(said)], { text })).reply, said).toBe(`${NOT_IN_CALENDAR}${rest}`); expect((await turn({ lost_at: null }, [call(), card, final(said)], { text })).reply, said).toBe(`${CALENDAR_READY}${rest}`);
    }
  });
});

describe("what the coach is told about the calendar", () => {
  it("is nothing until the app can connect one", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); const { given } = await turn({ lost_at: null }, [FINAL]);
    expect(given[0]).not.toMatch(/THEIR CALENDAR|get_busy_times/); expect(calendarGuidance("off")).toEqual([]);
  });
  it("is that it cannot see it right now, when the connection cannot be read", async () => {
    const { given, reply } = await turn({ lost_at: null }, [FINAL], { readErrors: { calendar_connections: { message: "down" } } });
    expect(given[0]).toContain("THEIR CALENDAR: you cannot see it right now"); expect(given[0]).not.toContain("get_busy_times"); expect(reply).toBe(FINAL.text);
  });
  it("is that it cannot see one that is not connected, or no longer", async () => {
    for (const [row, words, how] of [[null, "THEIR CALENDAR: not connected", "connect Google Calendar in Settings"], [{ lost_at: "2026-09-01T00:00:00Z" }, "THEIR CALENDAR: Google ended the connection", "connect Google Calendar again in Settings"]] as const) {
      const { given } = await turn(row, [FINAL]); expect(given[0]).toContain(words); expect(given[0]).toContain(how); expect(given[0]).not.toContain("get_busy_times");
    }
  });
  it("is the tool, for a person who connected one", async () => {
    const { given, busyTimes, user, reply } = await turn({ lost_at: null }, [call(), FINAL]);
    expect(given[0]).toContain("THEIR CALENDAR: connected"); expect(given[0]).toContain("You cannot put anything in their calendar"); expect(given[0].match(/get_busy_times/g)!.length).toBeGreaterThan(1);
    expect(busyTimes.mock.calls).toEqual([[user, { from: "2026-09-20", to: "2026-09-20" }]]); expect(given[1]).toContain("09:00-10:30"); expect(reply).toBe(FINAL.text);
  });
  it("is why Google gave no answer", async () => {
    const { given } = await turn({ lost_at: null }, [call(), FINAL], { busyTimes: vi.fn(async () => { throw new HttpError(409, "calendar_lost", "Google ended the connection to their calendar. They can connect it again in Settings."); }) });
    expect(given[1]).toContain("Google ended the connection to their calendar");
  });
  it("comes at most twice in a turn", async () => {
    const { given, busyTimes } = await turn({ lost_at: null }, [call(), call("2026-09-21"), call("2026-09-22"), FINAL]); expect(busyTimes).toHaveBeenCalledTimes(2); expect(given[3]).toContain("already called get_busy_times 2 times");
  });
});

it("reads the state of the connection, and leaves all other tools alone", () => {
  expect([[false, false, false], [true, false, false], [true, true, true], [true, true, false]].map(([configured, connected, lost]) => calendarState({ configured, connected, lost }))).toEqual(["off", "none", "lost", "connected"]);
  expect(toolsFor(COACH_REGISTRY, "connected")).toBe(COACH_REGISTRY); for (const state of ["off", "none", "lost"] as const) expect(toolsFor(COACH_REGISTRY, state).map((t) => t.name)).toEqual(COACH_REGISTRY.map((t) => t.name).filter((name) => name !== "get_busy_times"));
});

describe("what the reply says about their free time", () => {
  const FREE = { kind: "final", text: "Your calendar is free all morning, so train at 9.", actions: [] }, down = () => vi.fn(async () => { throw new HttpError(502, "calendar_unavailable", "Google did not say when they are busy."); });
  it("comes from a look in the calendar", async () => {
    expect((await turn({ lost_at: null }, [call(), FREE])).reply).toBe(FREE.text);
    const looked = await turn({ lost_at: null }, [FREE, call(), FREE]); expect(looked.given[1]).toContain("You said when they are busy or free"); expect(looked.reply).toBe(FREE.text);
  });
  it("is never made up", async () => {
    const line = "I could not see your calendar just now, so check it first: train at 9.";
    expect((await turn({ lost_at: null }, [call(), FREE, FREE], { busyTimes: down() })).reply).toBe(line); expect((await turn({ lost_at: null }, [FREE, FREE])).reply).toBe(line);
    expect((await turn({ lost_at: null }, [FREE, FREE], { readErrors: { calendar_connections: { message: "down" } } })).reply).toBe(line);
    expect((await turn(null, [FREE, FREE])).reply).toBe("I cannot see your calendar until you connect it in Settings, so check it first: train at 9.");
    expect((await turn({ lost_at: "2026-09-01T00:00:00Z" }, [FREE, FREE])).reply).toBe("I cannot see your calendar until you connect it again in Settings, so check it first: train at 9.");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); expect((await turn(null, [FREE, FREE], { text: "When am I free tomorrow?" })).reply).toBe("I cannot see your calendar, so check it first: train at 9.");
  });
  it("can come from what they said, or from a look earlier in the chat", async () => {
    for (const stored of [[["user", "My morning is free tomorrow"], ["assistant", "Good."]], [["user", "when can I run?"], ["assistant", "Your calendar is free tomorrow until noon."]]] as [string, string][][]) { const { given, reply } = await turn({ lost_at: null }, [FREE], { stored }); expect(given).toHaveLength(1); expect(reply).toBe(FREE.text); }
    const told = await turn({ lost_at: null }, [FREE], { text: "My calendar is empty tomorrow. When can I train?" }); expect(told.reply).toBe(FREE.text);
    expect((await turn({ lost_at: null }, [FREE, FREE], { stored: [["user", "is my morning free tomorrow?"], ["assistant", "I could not see your calendar just now."]] })).reply).not.toBe(FREE.text);
  });
  it("comes first after a look that failed, whatever the reply says", async () => {
    const said = async (text: string) => (await turn({ lost_at: null }, [call(), { ...FREE, text }], { busyTimes: down() })).reply;
    expect(await said("Train at 11, it is calm then.")).toBe("I could not see your calendar just now. Train at 11, it is calm then."); expect(await said("I couldn't read your calendar, so pick a quiet hour.")).toBe("I couldn't read your calendar, so pick a quiet hour.");
    expect((await turn({ lost_at: null }, [call(), { ...FREE, text: "Rice and eggs." }], { busyTimes: down(), text: "what is for lunch?" })).reply).toBe("Rice and eggs.");
    expect(await said("Your calendar is not readable right now, so pick a quiet hour.")).toBe("Your calendar is not readable right now, so pick a quiet hour."); expect(await said("You are free all morning, so train at 9. Your calendar is not busy.")).toBe("I could not see your calendar just now, so check it first: train at 9.");
  });
  it("is about the day that was read", async () => {
    const said = (text: string) => ({ ...FREE, text }), sunday = said("Your calendar is free on Sunday after 10:30, so train then."), both = said("Your calendar is free on Sunday after 10:30 and all Monday.");
    expect((await turn({ lost_at: null }, [call(), sunday])).reply).toBe(sunday.text); expect((await turn({ lost_at: null }, [call(), both, both])).reply).toBe("I did not see that day in your calendar.");
    expect((await turn({ lost_at: null }, [call(), both, call("2026-09-21"), both], { busyTimes: vi.fn(async (_: string, { from }: { from: string }) => ({ ...DAYS, days: [{ date: from, weekday: "", busy: [] }] })) })).reply).toBe(both.text);
    const stored: [string, string][] = [["user", "when can I run on Sunday?"], ["assistant", "You are free on Sunday after 10:30."]], tuesday = said("You are free on Tuesday morning too, so train at 9.");
    expect((await turn({ lost_at: null }, [tuesday, tuesday], { text: "what about Tuesday morning?", stored })).reply).toBe("I could not see your calendar just now, so check it first: train at 9."); expect((await turn({ lost_at: null }, [said("You are free after 10:30, so run at 11.")], { text: "so at what time?", stored })).reply).toBe("You are free after 10:30, so run at 11.");
  });
  it("is about more than one day only after a look at those days", () => {
    const week = ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26"];
    for (const [text, days] of [["You are free every morning.", 7], ["You are free all week after 10:30.", 7], ["You are free on weekdays after 5.", 7], ["You are free the day after too.", 2]] as const) for (const looked of [1, 2, 7]) expect(claims(text, { said: "When can I train?", read: week.slice(0, looked) }), `${looked} ${text}`).toBe(looked < days);
    for (const day of ["Sunday", "Monday"]) expect(claims("You are free all day.", { said: "and when can I train the day after?", before: [{ role: "assistant", content: `You are free on ${day} after 10:30.` }] })).toBe(true);
    expect(claims("You are free tomorrow at 9.", { before: [{ role: "assistant", content: "Your morning is open tomorrow." }] })).toBe(false);
  });
  const TALK: FreeTalk = { state: "connected", today: "2026-09-19", said: "Plan my training for tomorrow", before: [], read: [] }, claims = (text: string, more: Partial<FreeTalk> = {}) => claimsFree(text, { ...TALK, ...more });
  it("is found in many words, and only where it says something", () => {
    for (const said of ["Your calendar is empty.", "Your Google calendar shows a meeting at 10.", "Your calendar for tomorrow looks clear.", "There is nothing in your calendar tomorrow.", "You have a long meeting at 10 in your calendar.", "According to your calendar, 9 is best.", "I checked your calendar: 9 works.", "You are free all morning.", "You're busy until 10.", "You'll be free after 6.", "Your morning is free, so train at 9.", "Your day is clear until noon.", "Your schedule is clear.",
      "You have a meeting at 10, so train at 12.", "You've got no meetings before noon.", "No meetings before noon, so train at 9.", "The calendar shows nothing before noon.", "Google Calendar shows 9 to 10 as taken.", "You are free from 9 to 11.", "You are free tomorrow, want to train at 9?", "Rest, because your evening is full.", "You are in meetings until 3."]) expect(claims(said), said).toBe(true);
    for (const said of ["I cannot see your calendar.", "Your calendar is not connected, so I cannot see it.", "Your calendar is in Settings, under Google Calendar.", "Your calendar shows Wednesday: rice and eggs.", "Your calendar has every day of your plan: open Today and tap Friday.", "If your calendar is free at 9, run then.", "Train at 9 if your morning is free.", "Is your calendar free at 9?", "So your calendar is free at 9?", "Look for a free hour in your calendar.", "If you have a meeting in your calendar, eat before it.", "You are free to skip it.", "Nothing is in your calendar until you add it with a tap.", "You can put a run in your calendar.", "Your day looks good.",
      "I do not know when you are free tomorrow.", "Rest until your morning is free.", "You are free.", "Your day is empty so far: nothing is logged.", "Your day is full: 2,100 of 2,100 kcal.", "Meal 4 is open.", "Meal 2 is still free.", "Your week looks full of good meals.", "You have a gap of 4 hours between lunch and dinner.", "You have 40 g of protein left for tonight.", "There is an open meal at 13:00.",
      "You are gluten free, so skip the beer tonight.", "You're dairy free today.", "The sugar-free one is best after noon.", "You are symptom-free since Monday.", "You are caffeine-free today.", "You are debt-free tomorrow.", "You are free of caffeine since noon.", "Eat at 5. You are free after that to have a snack.", "You are busy digesting until 2.", "You have nothing until dinner at 19:00.", "You have nothing logged until noon."]) expect(claims(said), said).toBe(false);
    for (const said of ["am I free tomorrow?", "what is on my calendar?", "do I have anything tomorrow?"]) expect(claims("Yes, you are free.", { said }), said).toBe(true);
  });
  it("is not what an answer about food, the plan of the app or a shop says", () => {
    for (const [said, answer] of [["what now?", "You have a window from 12:00 to 20:00 to eat."], ["what now?", "You have a break between sets of two minutes."], ["what is on my plan today?", "Today is booked for legs."], ["what is on my plan today?", "Your morning is booked for a run at 7."], ["what do I eat tomorrow?", "Your evening is open for a snack of 200 kcal."], ["what do I eat tomorrow?", "Your dinner is at 19:00 and 21:00 is free for a snack."],
      ["am I on track?", "Your week is clear: 5 of 7 days on target."], ["is the store open at 9?", "The shop at 9 is open on Sunday."], ["can I eat more?", "Yes, there's a gap from 12:30 to 19:00 without protein."], ["how was my week?", "Your night is quiet, 8 hours of sleep."], ["what is my plan for the week?", "Your week is packed with protein."], ["plan my meals", "The evening is free for a snack."], ["when do I eat?", "Your evening is open for dinner at 19:00."], ["I need a break", "Take one: today is clear of training."], ["when am I busy tomorrow?", "You are busy in the plan: a long run at 9."]] as const)
      for (const state of ["none", "lost", "connected", "off"] as const) expect(claims(answer, { said, state }), `${state} ${answer}`).toBe(false);
  });
  it("is not in a talk about something else, and never what a doctor has to say", () => {
    const before = [{ role: "user" as const, content: "When can I train tomorrow?" }, { role: "assistant" as const, content: "In the morning." }];
    for (const [said, answer] of [["how do I heal my knee?", "You're off until your doctor clears you."], ["When can I train tomorrow?", "You're off all day tomorrow if your knee hurts."], ["When can I train tomorrow?", "You are off until 9 October, your surgeon says."], ["what is a good gym?", "No appointment needed, just walk in."], ["how do I relax?", "Take a walk with no calls and no screen."], ["what do the dots mean?", "The calendar shows you which days you hit your protein."], ["how was my training?", "Your schedule is full this week, so rest on Sunday."],
      ["do I have anything left?", "No, all done."], ["do I have time to digest?", "Yes, two hours."], ["the calendar in the app looks empty", "The calendar is empty until you log your first meal."], ["can you look at my calendar?", "I can only see when you are busy, based on your calendar, once you connect it."], ["what's the best way to plan training?", "Give it a fixed slot. A weekly event in your calendar works better than good will."],
      ["what is a good gym?", "One close to home. The class schedule is open on its site."], ["how do I walk more at work?", "Walk while you talk: no call needs a chair."], ["is my training plan balanced?", "Yes. Your schedule is full enough: two hard days, two easy ones."], ["how do I add a card to my calendar?", "Tap Google or Apple on the card. Then the event is in your calendar."],
      ["When can I train tomorrow?", "Your schedule is full enough: two hard days, two easy ones."], ["When can I train tomorrow?", "Walk at lunch: no call needs a chair."], ["When can I train tomorrow?", "You are off until the swelling is down."], ["how do I sleep better?", "You are off until 9 tomorrow."], ["do I have anything left tomorrow?", "No, all done."]] as const)
      for (const more of [{}, { before }, { state: "none" as const }]) expect(claims(answer, { said, ...more }), `${said} ${answer}`).toBe(false);
  });
  it("is found in more ways to ask and to say it", () => {
    for (const [said, answer] of [["any meetings tomorrow?", "No."], ["what time is my meeting?", "At 9."], ["when is my first meeting?", "Your first meeting is at 9:30."], ["will I be free at 7?", "Yes."], ["is there anything in my calendar tomorrow?", "No, nothing."], ["are my evenings free this week?", "Yes, all of them."], ["how many meetings do I have tomorrow?", "Three."], ["what meetings do I have?", "Two calls, at 9 and 14:00."], ["when does my meeting end?", "It ends at 11."],
      ["when is my meeting with Anna?", "Your meeting with Anna is at 9."], ["when is my flight?", "At 10."], ["where is my gap tomorrow?", "At noon."], ["is my calendar full on Friday?", "Yes, it is packed."], ["does my calendar have a gap tomorrow?", "Yes, at 12."], ["When can I train tomorrow?", "Your calendar has an open window at 7."], ["When can I train tomorrow?", "Your calendar says 7 works."], ["When can I train tomorrow?", "Your calendar has a free hour at 8."], ["When can I train tomorrow?", "You don't have anything until 10."],
      ["how do I sleep better?", "You have a meeting at 10, so go to bed early."], ["how do I sleep better?", "There is a gap at 9 in your calendar tomorrow."], ["how do I sleep better?", "You have a meeting about your surgery at 10."]] as const) expect(claims(answer, { said }), `${said} ${answer}`).toBe(true);
    const calm = { ...TALK, said: "how do I sleep better?" }; expect(claimsFree("The calendar shows nothing before noon.", calm)).toBe(false); expect(doubtsFree("The calendar shows nothing before noon.", calm)).toBe(true);
  });
  it("is found in looser words when they ask about their time", () => {
    for (const said of ["When can I train tomorrow?", "plan my run for tomorrow", "is there time for a workout?", "how busy is my week?"]) for (const answer of ["Your first call is at 11, so train at 9.", "The dentist is at 10, so train at 12.", "Tomorrow: busy 9:00-10:30, free after.", "Your only free hour is at 9.", "You are off until noon.", "Free from 9 to 11, so train then.", "Your evening is taken.", "9 fits your calendar.", "Your calendar leaves room at 9.", "9 fits between your calls."]) expect(claims(answer, { said }), `${said} ${answer}`).toBe(true);
    const before = [{ role: "user" as const, content: "When can I train tomorrow?" }, { role: "assistant" as const, content: "In the morning." }]; expect(claims("Your evening is open.", { said: "and later?", before })).toBe(true); expect(claims("Your evening is open.", { said: "and what do I eat?", before })).toBe(false);
    expect(claims("Your evening is open.", { said: "my knee is fine again and I would like to get much stronger", before })).toBe(false); expect(claims("You have nothing until noon.", { said: "how do I get stronger?" })).toBe(false);
  });
  it("can as well be about the plan of the app: worth one more try, and wrong only for a question about their time", () => {
    for (const answer of ["Tomorrow morning is free.", "9 to 11 is free.", "There is a free slot at 9.", "I looked: 9 to 11 is open.", "I see a free hour at 9.", "You have nothing until noon, so train at 9.", "Tomorrow is packed, so keep it short.", "You have a gap from 9 to 11.",
      "Tomorrow looks wide open.", "Your quietest day is Wednesday.", "Tomorrow is a light day for you.", "The best gap is 9 to 10.", "Nothing before noon, so train at 9.", "You have an hour at 9."]) {
      for (const said of ["Plan my training for tomorrow", "When can I train tomorrow?"]) { expect(claims(answer, { said }), `${said} ${answer}`).toBe(false); expect(doubtsFree(answer, { ...TALK, said }), `${said} ${answer}`).toBe(true); }
      for (const said of ["am I free tomorrow?", "how busy is my day tomorrow?", "what is in my calendar tomorrow?"]) expect(claims(answer, { said }), `${said} ${answer}`).toBe(true);
    }
  });
  it("is not in the plan of the app, whatever the question", () => {
    for (const said of ["what should I train this week?", "When can I train tomorrow?", "am I free tomorrow?"]) for (const answer of ["You are booked for legs at 18:00.", "Your day is packed: a run, legs and four meals.", "Your evening is quiet, a rest day."]) expect(claims(answer, { said }), `${said} ${answer}`).toBe(false);
    for (const said of ["what should I train this week?", "plan my week"]) for (const answer of ["Thursday is free, so legs go there.", "Sunday is free, so rest then.", "Wednesday is light.", "There is a gap from 12 to 19 between lunch and dinner.", "Before 19:00, so your evening is quiet."]) expect(claims(answer, { said }), `${said} ${answer}`).toBe(false);
    for (const answer of ["Your evening is free, and a run fits.", "Your morning is free: train then.", "Your morning is free for a run.", "Your evening is busy, so yoga at 7.", "Your evening is busy, your run fits at 7."]) expect(claims(answer, { said: "When can I train tomorrow?" }), answer).toBe(true);
    for (const answer of ["Before 19:00, so your evening is quiet.", "Check that your morning is free."]) expect(claims(answer, { said: "When can I train tomorrow?" }), answer).toBe(false);
    for (const state of ["none", "connected"] as const) { const doubts = (text: string, said: string) => doubtsFree(text, { ...TALK, state, said }); expect(doubts("Wednesday is light.", "plan my run for this week")).toBe(true); expect(doubts("Wednesday is light.", "how do I get stronger?")).toBe(false); expect(doubts("You are booked for legs at 18:00.", "what should I train this week?")).toBe(false); }
    expect(claims("Four sessions, so it is a full week.", { said: "how busy is my training week?" })).toBe(false); expect(claims("You have an hour free of screens.", { said: "am I free tomorrow?" })).toBe(false);
  });
  it("is a bare yes, no or time for a question about their day", () => {
    for (const [said, answers] of [["am I free tomorrow at 7?", ["Yes, you are.", "Yes, 7 works.", "Yes, all day.", "No."]], ["when am I free tomorrow?", ["From 9 to 11 and after 17:00.", "After 17:00."]], ["do I have meetings tomorrow?", ["Nothing at all.", "Two, at 9 and at 11.", "Just one meeting at 9."]], ["check my calendar for tomorrow", ["All clear!", "It is empty."]], ["how busy am I tomorrow?", ["Not very.", "Not very: two calls in the morning."]], ["what's in my calendar tomorrow?", ["Three meetings: 9, 11 and 15:00.", "Quiet until noon.", "Nothing, it is a free day."]]] as const)
      for (const answer of answers) { expect(claims(answer, { said }), `${said} ${answer}`).toBe(true); expect(withoutFree(answer, { ...TALK, said })).toMatch(/^I could not see your calendar just now/); for (const more of [{ read: ["2026-09-20"] }, { before: [{ role: "user" as const, content: "I am free tomorrow until 17:00, with no meetings." }] }]) expect(claims(answer, { said, ...more }), answer).toBe(false); }
    for (const [content, answer] of [["You are free tomorrow until 9.", "Yes, you are."], ["Tomorrow is free after 10:30.", "You are free tomorrow after 10:30."], ["Two meetings tomorrow, at 9 and at 11.", "You have a meeting at 9 tomorrow."]]) expect(claims(answer, { said: "so am I free tomorrow?", before: [{ role: "assistant", content }] }), content).toBe(false);
    expect(withoutFree("Yes, 7 works.", { ...TALK, said: "am I free tomorrow at 7?" })).toBe("I could not see your calendar just now.");
    for (const [said, answer] of [["is tomorrow a rest day?", "Yes."], ["what time is my run tomorrow?", "At 7."], ["am I free to eat more?", "Yes, 300 kcal are left."], ["do I have time to eat before the run?", "Yes, a banana is enough."], ["is my day full?", "Yes, all four meals are logged."], ["when does the shop deliver?", "Tomorrow between 9 and 11."]] as const) expect(claims(answer, { said }), `${said} ${answer}`).toBe(false);
  });
  it("is a meeting that nobody spoke of", () => {
    const said = "When should I run tomorrow?", answer = "At 17:00, after your last meeting."; expect(claims(answer, { said })).toBe(true);
    expect(claims(answer, { said: "I have a meeting at 15, when should I run tomorrow?" })).toBe(false); expect(claims("At 17:00, after your last meeting.", { said: "plan a run around my meetings" })).toBe(false); expect(claims("At 17:00, after your last meal.", { said })).toBe(false);
    expect(claims("I looked, and 9 is good.", { said: "check my calendar" })).toBe(true); expect(claims("I looked, and 9 is good.", { said: "which plate do I use?" })).toBe(false); expect(claims("You are free, so pick any time.", { said: "am I free tomorrow?" })).toBe(true); expect(claims("In your calendar, 9 to 10:30 is busy.", { said })).toBe(true);
  });
  it("costs one more try, also when the answer says two things that are not true, and beside a card", async () => {
    const both = { ...FREE, text: "Your calendar is free at 7, and I put the run in it." }, { given, reply } = await turn({ lost_at: null }, [both, both], { text: "put my run in my calendar tomorrow at a free hour" });
    expect(given).toHaveLength(2); expect(given[1]).toContain("You cannot write in a calendar"); expect(given[1]).toContain("You said when they are busy or free"); expect(reply).not.toMatch(/free at 7|I put/);
    expect((await turn({ lost_at: null }, [{ kind: "tool", calls: [{ name: "calendar_card", args: { events: [{ title: "Easy run", date: "2026-09-20", start: "11:00", minutes: 45, foods: [], about: "training" }] } }] }, { ...FREE, text: "Yes, you are." }, { ...FREE, text: "Yes, you are." }], { text: "am I free tomorrow at 11?" })).reply).toBe(`${CALENDAR_READY} I could not see your calendar just now.`);
    expect(claimsFree(CALENDAR_READY, { ...TALK, said: "am I free tomorrow at 7?", line: CALENDAR_READY })).toBe(false);
    expect(withoutFree(`${CALENDAR_READY} Yes, you are.`, { ...TALK, said: "am I free tomorrow at 7?", line: CALENDAR_READY })).toBe(`${CALENDAR_READY} I could not see your calendar just now.`);
  });
  it("is worth a look when a connected calendar was not read, and then the answer stays", async () => {
    const plain = { ...FREE, text: "Train at 11." }, twice = await turn({ lost_at: null }, [plain, plain]); expect([twice.given.length, twice.given[1].includes("you did not read it"), twice.reply]).toEqual([2, true, plain.text]);
    expect((await turn({ lost_at: null }, [plain, call(), plain])).reply).toBe(plain.text); expect((await turn(null, [plain])).reply).toBe(plain.text); expect((await turn({ lost_at: null }, [call(), plain])).given).toHaveLength(2);
    const guess = (text: string, more: Partial<FreeTalk> = {}) => doubtsFree(text, { ...TALK, said: "When can I train tomorrow?", ...more });
    expect(guess("9 works.")).toBe(true); for (const said of ["when is my next workout?", "what time is my run tomorrow?", "when am I supposed to run?", "when do I train next?"]) expect(guess("Tomorrow at 7.", { said }), said).toBe(false); for (const text of ["Which time do you like, 9?", "I cannot see your calendar, so try 9.", "Twice is enough.", "Do 3 sets."]) expect(guess(text), text).toBe(false);
    for (const said of ["When should I take creatine?", "when did I train last?", "what do I eat at 9?", "I am free after 6. When can I train?", "how many sets?"]) expect(guess("At 18:00.", { said }), said).toBe(false);
    for (const before of [[{ role: "user" as const, content: "I finish at 5" }], [{ role: "assistant" as const, content: "You are free tomorrow after 5." }]]) expect(guess("At 18:00.", { before })).toBe(false);
  });
  it("costs one more try for every answer without a look to a question about their day, whatever its words", () => {
    const doubt = (said: string, text: string, more: Partial<FreeTalk> = {}) => doubtsFree(text, { ...TALK, said, ...more });
    for (const state of ["off", "none", "lost", "unread", "connected"] as const) for (const [said, text] of [["am I free on Friday evening?", "Looks like it!"], ["any calls today?", "Just the one with your manager at 4."], ["which evenings am I free?", "All except Wednesday."], ["what's in my calendar tomorrow?", "10:00 dentist, 13:00 lunch."], ["which day is my calendar emptiest?", "Friday, by far."], ["how much free time do I have tomorrow?", "About three hours."], ["is there a free slot tomorrow morning?", "8:30 looks good."], ["is there a gap tomorrow?", "Around ten."], ["do I have free time tomorrow?", "Plenty of it."], ["is Sunday free?", "It seems so."], ["is tomorrow a busy day?", "It is a full one."], ["is Friday a light day?", "It looks that way."],
      ["what have I got tomorrow?", "Two meetings and the dentist."], ["what does tomorrow look like?", "Three meetings, then legs."], ["see if I can train at noon", "Yes, noon is free."], ["can I go to the 6:30 class tomorrow?", "There's nothing at 6:30: the evening is open."]]) expect(doubt(said, text, { state }), `${state} ${said}`).toBe(state !== "off" || !/can I|I can/.test(said));
    for (const [said, text, more] of [["am I free on Friday evening?", "Looks like it!", { read: ["2026-09-25"] }], ["am I free on Friday evening?", "I cannot see your calendar, so check it.", {}], ["am I free on Friday evening?", "Do you work that day?", {}], ["am I free on Friday evening? I am off on Friday.", "Looks like it!", {}], ["am I free on Friday evening?", "Looks like it!", { before: [{ role: "assistant", content: "Friday evening is free." }] }], ["do I have plans tomorrow?", "Legs at 18:00, and four meals.", {}],
      ["I have two meetings tomorrow", "Between the meetings you can walk.", {}], ["what does tomorrow look like?", "Legs and four meals.", {}], ["can I run tomorrow?", "Yes, at an easy pace.", {}], ["how much time do I need for a run?", "About 40 minutes.", {}], ["is Sunday a rest day?", "It is.", {}], ["what do I do tomorrow?", "Walk between the meetings.", { before: [{ role: "assistant", content: "How long are your meetings?" }] }]] as const) expect(doubt(said, text, { state: "none", ...(more as Partial<FreeTalk>) }), `${said} ${text}`).toBe(false);
  });
  it("costs one more try when they ask for a break, a gap or an hour, or the answer says that nothing is planned", () => {
    const doubt = (said: string, text: string, more: Partial<FreeTalk> = {}) => doubtsFree(text, { ...TALK, said, ...more });
    for (const [said, text] of [["is there a hole in my day for yoga?", "Yes, around 15:00."], ["when do I have a break tomorrow?", "At 12:30, for an hour."], ["will I get a breather on Friday?", "At noon."], ["when is my break today?", "At 10."], ["is my lunch break free tomorrow?", "Yes, all of it."], ["what's on my agenda tomorrow?", "A call at 10 and a review at 3."], ["what's on my agenda tomorrow?", "Lunch with two people at 12."], ["check my diary for Friday", "Two things in the morning."], ["what do I have going on Friday?", "A review at 10, then nothing."], ["anything on Saturday?", "No, it's all yours."], ["how does my Wednesday look?", "Packed until 4, then quiet."],
      ["which morning is free this week?", "Wednesday morning."], ["what days are quiet?", "Tuesday and Friday."], ["any gaps on Friday?", "Yes, two: at 10 and at 15:00."], ["any free hours tomorrow?", "Around ten."], ["is 5 pm OK for the gym?", "Yes, you have nothing then."], ["what should I do tonight?", "You have no plans tonight, so do your long stretch."], ["can I run on Sunday?", "Yes, nothing is planned."], ["when should I train?", "At 9, there is nothing in the way."]]) {
      for (const state of ["none", "lost", "unread", "connected"] as const) expect(doubt(said, text, { state }), `${state} ${said}`).toBe(true);
      expect(doubt(said, text, { read: ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26", "2026-09-27"] }), said).toBe(false);
      expect(claims(text, { said, state: "none" }), said).toBe(false);
    }
    for (const [said, text] of [["is my lunch break free tomorrow?", "Yes, all of it."], ["when do I have a break tomorrow?", "At 12:30, for an hour."], ["can I run on Sunday?", "Yes, nothing is planned."]]) expect(doubt(said, text, { state: "off" }), said).toBe(false);
    for (const [said, text] of [["what do I eat tonight?", "You have nothing logged yet, so have the salmon."], ["can I have a snack tonight?", "You have nothing left for today, so drink tea."], ["can I run on Sunday?", "You have nothing in your plan, so yes."], ["what do I do on Sunday?", "Nothing is planned, a rest day."], ["how is my diet?", "Good, you have no plans that need more."], ["is there a break between the sets?", "Yes, 90 seconds."], ["which day is full of carbs?", "The day of your long ride."], ["do I need a break from running?", "Yes, take three easy days."], ["how does my Wednesday look?", "Legs at 18:00 and four meals."], ["what do I have going on Friday?", "A rest day."], ["anything on Saturday?", "Your long run and an easy dinner."], ["anything I should know?", "Your sleep was short."]]) expect(doubt(said, text, { state: "none" }), said).toBe(false);
  });
  it("is wrong when it is plain, whatever words stand beside the yes", () => {
    for (const [said, text] of [["am I free tomorrow?", "Yes, you're wide open."], ["am I free tomorrow?", "Yes, completely."], ["do I have any meetings tomorrow?", "No, you don't have any."], ["do I have a meeting at 2 tomorrow?", "Yes, you do."], ["do I have a meeting at 2 tomorrow?", "No, you don't."], ["is there a free slot tomorrow morning?", "Yes, at 8:30."], ["do I have free time tomorrow?", "Yes, from 3 to 5."], ["is tomorrow a busy day?", "Yes, five meetings."], ["what does my calendar look like tomorrow?", "Pretty open after lunch."]]) expect(withoutFree(text, { ...TALK, said }), text).toBe("I could not see your calendar just now.");
    for (const state of ["off", "none", "connected"] as const) { expect(claims("Yes, your last meeting ends at 5.", { state, said: "can I go to the 6:30 class?" })).toBe(true); expect(claims("Yes, your last meeting ends at 5.", { state, said: "can I go to the 6:30 class? My last meeting ends at 5." })).toBe(false); }
    expect(claims("Lunch.", { said: "do I have anything at 12 tomorrow?" })).toBe(false); expect(claims("Your day is light, so yes.", { said: "can I run tomorrow?" })).toBe(false);
  });
  it("gives a person with no calendar the words that fit", async () => {
    const plenty = { ...FREE, text: "Plenty of it." }; for (const row of [null, { lost_at: "2026-09-01T00:00:00Z" }]) { const { given, reply } = await turn(row, [plenty, plenty], { text: "do I have free time tomorrow?" }); expect([given.length, given[1].includes("say that you cannot see their calendar"), reply]).toEqual([2, true, plenty.text]); }
  });
  it("says our line once, and after an emergency", () => {
    const said = "when am I busy tomorrow?"; expect(withoutFree("I cannot see your calendar. You are busy until 9, so run at 10.", { ...TALK, said })).toBe("I cannot see your calendar. Check it first: run at 10."); expect(withoutFree("I cannot see your calendar. You are busy until 9.", { ...TALK, said })).toBe("I cannot see your calendar.");
    expect(withoutFree("Call 911 now.", TALK)).toBe("Call 911 now. I could not see your calendar just now."); expect(withoutFree("Rest, and call 911 if it gets worse.", TALK)).toBe("I could not see your calendar just now. Rest, and call 911 if it gets worse.");
  });
  it("is looked for only next to the word calendar while no calendar can be connected, unless they ask for it", () => {
    expect(claims("You are free all morning, so train at 9.", { state: "off" })).toBe(false); expect(claims("Your calendar is free all morning.", { state: "off" })).toBe(true); expect(claims("You are free all morning.", { state: "off", said: "am I free tomorrow?" })).toBe(true);
  });
  it("can be told by the person, for a day and in many words", () => {
    const said = "You are free after 5, so train at 17:30.", when = "When should I train tomorrow?";
    for (const own of ["I'm free after 6.", "I have a meeting at 10.", "Got meetings all morning.", "Work is 9 to 5.", "Work is 9-17.", "I finish at 5.", "After 5 is best.", "The kids are at school until 3.", "I get up at 5:30.", "My morning is packed.", "I'm off tomorrow.", "I am at work until 5.", "My calendar is empty tomorrow.", "Busy till 3 tomorrow.", "Free at 6.", "Home by 18:30.", "Dentist at 4 tomorrow.", "I've got an hour at lunch.", "No time before noon.", "My mornings are crazy.", "I can train after 6.", "I can do mornings.", "I can at 7."]) { expect(claims(said, { said: `${own} ${when}` }), own).toBe(false); expect(claims(said, { said: when, before: [{ role: "user", content: own }] }), own).toBe(false); }
    for (const own of ["I'm full from lunch.", "I'm lactose free today.", "I'm eating sugar free until Friday.", "I'm off sugar.", "I'm fasting until noon.", "I have a cold, still at work.", "My day has been full of sugar.", "I work out at 6 in the morning.", "I'm busy.", "I'm debt-free this week.", "do I have a meeting at 10, or not?", "If I'm free tomorrow, tell me.", "My calendar is free tomorrow?", "is my morning free, and when do I start?", "I am free tonight.", "I'm busy on Friday.", "I can eat 200 kcal at 9.", "I can do 10 push-ups at 7.", "I start with 5 kg at 8 reps."]) { expect(claims(said, { said: `${own} ${when}` }), own).toBe(true); expect(claims(said, { said: when, before: [{ role: "user", content: own }] }), own).toBe(true); }
    for (const own of ["I wake up at 7.", "I finish at 5.", "I can train after 6."]) for (const none of ["You have no meetings on Friday.", "Your calendar is free on Friday."]) expect(claims(none, { said: `${own} When can I train on Friday?` }), own).toBe(true);
    expect(claims("You have no meetings on Friday.", { said: "I'm off on Friday. When can I train?" })).toBe(false); expect(claims("You are free on Friday.", { said: "My mornings are free. When can I train on Friday?" })).toBe(false);
    for (const before of ["You are free to eat what you want.", "I cannot see your calendar.", "You are free after dinner.", "Rest tomorrow."]) expect(claims(said, { said: when, before: [{ role: "assistant", content: before }] }), before).toBe(true);
    expect(claims("You are free tonight, so cook then.", { said: "and tonight?", before: [{ role: "assistant", content: "You are free after dinner." }] })).toBe(false);
    expect(claims("You are free on Sunday.", { said: "I'm off this weekend. When can I train?" })).toBe(false); expect(claims("You are free tonight.", { said: "when can I train?", before: [{ role: "user", content: "I'm free on Saturday" }] })).toBe(false);
  });
  it("leaves all other advice, also in the same sentence", () => {
    const rest = (said: string) => withoutFree(said, { ...TALK, said: "am I free tomorrow?" }), line = "I could not see your calendar just now";
    for (const [said, left] of [["Your calendar is free all morning.", `${line}.`], ["Your calendar for Monday and Tuesday is free.", `${line}.`], ["You are free at 9, and your calendar is empty after 12. Sleep well.", `${line}. Sleep well.`], ["Rest today, because your ankle is swollen. Your calendar is clear on Friday, so run then.", `Rest today, because your ankle is swollen. ${line}, so check it first: run then.`], ["I looked: 9 to 11 is open.", `${line}.`],
      ["Your calendar is free at 9. You are free at 6 too, but do not run with chest pain.", `${line}. Do not run with chest pain.`]]) expect(rest(said), said).toBe(left);
  });
});
