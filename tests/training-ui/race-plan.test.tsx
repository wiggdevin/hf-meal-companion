// @vitest-environment jsdom
/** "Train for a race" on Train: the form, every week before anything is saved, an honest no, and a week that is held after one that was missed. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { loadStore, saveStore } from "@/lib/store";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY, programDayOn, readActiveProgram } from "@/lib/training/active-program";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { raceProgram } from "@/lib/training/race-plan";
import { button, db, h, noBtn, openRow, openTrain, sees, setUp, tap, type, USER_ID } from "./_harness";

setUp({ ny: true }); // Wednesday, 10 March 2027.
const profile = (conditions: string[] = []) => ({ avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions, notes: null });
type Plan = { program: object | null; week: object | null };
let asked: number, health: () => Response, instances: { profileId: string }[], account: (Plan & { rev: number }) | null, sent: Plan[];
beforeEach(() => {
  let saved: { id: string; rev: number; name: string; exercises: string[] }[] = []; const real = globalThis.fetch;
  writeAccountItem(h, "training-prefs", JSON.stringify({ distanceUnit: "km" })); asked = 0; instances = []; account = null; sent = []; health = () => Response.json({ profile: profile(), rev: 1 });
  vi.stubGlobal("fetch", (async (to: RequestInfo | URL, init?: RequestInit) => {
    if (String(to) === "/api/constraints") { asked += 1; return health(); }
    if (String(to) === "/api/profile/instances") return Response.json({ instances, catalog: [], legacyProfileIds: [] });
    if (String(to) === "/api/training/plan") {
      if (init?.method === "POST") { const { baseRev, ...plan } = JSON.parse(String(init.body)) as Plan & { baseRev: number }; if (baseRev !== (account?.rev ?? 0)) return new Response("{}", { status: 409 }); sent = [...sent, plan]; account = { rev: baseRev + 1, ...plan }; }
      return Response.json({ plan: account });
    }
    if (String(to) !== "/api/training/routines") return real(to, init);
    if (!init?.method || init.method === "GET") return Response.json({ routines: saved });
    const b = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] }, routine = { id: b.id, rev: b.baseRev + 1, name: b.name, exercises: b.exercises };
    saved = [...saved.filter((r) => r.id !== b.id), routine]; return Response.json({ routine });
  }) as typeof fetch);
  return () => vi.unstubAllGlobals();
});
const sheet = () => screen.findByRole("dialog", { name: "Train for a race" });
const answer = async (date: string, weekly: string, longest: string) => {
  await waitFor(async () => expect((await button("See my plan") as HTMLButtonElement).disabled).toBe(false));
  type("Race day", date); type(/^What you run in a week now/, weekly); type(/^Your longest run lately/, longest); await tap("See my plan");
};
const LIFTS = buildProgramFromTemplate("hybrid-run-lift", { today: "2027-03-10", days: 4 });
const race = (start: string, weeks: number) => raceProgram({ race: "10k", date: shiftCalendarDay(start, weeks * 7 - 1), weekly: 20_000, longest: 8000, runs: 3, lifts: 0, unit: "km" }, { start, weeks }, LIFTS);
const put = (doc: object) => act(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc)); window.dispatchEvent(new Event(PROGRAM_CHANGED)); });

describe("train for a race", () => {
  it("shows every week first, then makes it the program with each distance on its day", async () => {
    await openTrain(false); await tap("Train for a race"); await answer("2027-05-23", "20", "8"); await sees("10 km race, Sun, May 23"); expect(readActiveProgram(h)).toBeNull();
    const weeks = within(screen.getByRole("list", { name: "Week by week" })).getAllByRole("listitem").map((li) => li.textContent);
    expect([weeks.length, weeks[0], weeks.at(-1)]).toEqual([10, "Start where you are20 km, the longest run 8 km.Week 1", expect.stringContaining("Race week")]);
    const said = (await sheet()).textContent; expect(said).toContain("10 weeks from Mon, Mar 15. Tue Easy Run, Thu Steady Run, Fri Strength A, Sun Long Run."); expect(said).toContain("This is general advice, not medical advice.");
    await tap("Start this plan"); await sees("10 km race is your program now"); expect(screen.queryByRole("dialog")).toBeNull();
    const doc = readActiveProgram(h)!; expect([doc.templateId, doc.weeks, programDayOn(doc, "2027-05-23")?.name]).toEqual(["race", 10, "Race day"]);
    await sees("Starts on Mon, Mar 15. Race day is Sun, May 23."); await tap("Week after"); fireEvent.click(within(screen.getByRole("region", { name: "Your week" })).getByRole("button", { name: /^Sun, 21, Long Run/ }));
    expect((await screen.findByRole("article", { name: /^Sun 21, Long Run/ })).textContent).toContain("8 km. Slow and easy, the longest of the week");
    await tap("Undo"); await waitFor(() => expect(readActiveProgram(h)).toBeNull());
  });
  it("offers the first safe day or a shorter race instead of a plan that is not safe", async () => {
    await openTrain(false); await tap("Train for a race"); await tap("Marathon"); await tap("4 runs"); await answer("2027-05-09", "40", "16");
    await sees("There is no safe plan for that"); noBtn("Start this plan"); await button("Train for a half marathon"); await tap(/^Race on /); await sees(/^Marathon, /);
    await tap("Change answers"); noBtn(/^Race on /); await answer("2027-05-09", "40", "16"); await tap("Train for a half marathon"); await sees("Half marathon, Sun, May 9");
  });
  it("says what is missing", async () => {
    await openTrain(false); await tap("Train for a race"); await answer("2027-03-10", "20", "8"); await sees("Choose the day of the race."); await answer("2027-05-23", "", "8"); await sees("Enter both distances in km, like 20.");
  });
  it.each([
    ["pregnancy", () => { health = () => Response.json({ profile: profile(["Pregnant"]), rev: 1 }); }, /Because of a health answer in your profile/],
    ["a kidney profile", () => { instances = [{ profileId: "ckd" }]; }, /Because of a health answer in your profile/],
    ["an age under 18", () => { const s = loadStore(); s.settings.birthYear = 2012; saveStore(s); }, /18/],
  ])("makes no plan with %s", async (_label, set, why) => {
    set(); await openTrain(false); await tap("Train for a race"); await sees("No race plan for now"); expect((await sheet()).textContent).toMatch(why); noBtn("See my plan");
  });
  it("makes no plan while the health answers can't be read, and asks again", async () => {
    health = () => new Response("{}", { status: 503 }); await openTrain(false); await tap("Train for a race"); await sees("Your health answers could not be read"); noBtn("See my plan");
    health = () => Response.json({ profile: profile(), rev: 1 }); await tap("Try again"); await button("See my plan"); expect(asked).toBe(2);
  });
  it("is under More too, and Change opens it for the plan that runs", async () => {
    put(LIFTS); await openTrain(); await openRow("Runs and rides"); await tap("Train for a race"); fireEvent.click(within(await sheet()).getByRole("button", { name: "Close" }));
    put(race("2027-03-08", 11)); const before = readActiveProgram(h); await sees("Week 1 of 11. Race day is Sun, May 23."); await tap("Change");
    await answer("2027-06-06", "20", "8"); await sees("It takes the place of 10 km race. You can undo that."); expect(readActiveProgram(h)).toEqual(before);
  });
  it("lets a run move by tapping, and leaves the race on its day", async () => {
    put(race("2027-03-08", 5)); await openTrain(); const week = within(await screen.findByRole("region", { name: "Your week" })), sunday = "2027-04-11"; expect(week.queryByText(/^0 exercises/)).toBeNull();
    for (let n = 0; n < 4; n++) await tap("Week after"); fireEvent.click(week.getByRole("button", { name: /^Sun, 11, Race day/ })); await screen.findByRole("article", { name: /^Sun 11, Race day/ }); noBtn("Change workout");
    fireEvent.click(week.getByRole("button", { name: /^Tue, 6, Easy Run/ })); await tap("Change workout"); await tap("Move to another day");
    const days = within(await screen.findByRole("list", { name: "Move Easy Run to" })); await days.findByText("Race day is on that day"); expect(days.queryByRole("button", { name: /Race day/ })).toBeNull();
    fireEvent.click(days.getByRole("button", { name: /^Wed/ })); await waitFor(() => expect(programDayOn(readActiveProgram(h)!, "2027-04-07")?.name).toBe("Easy Run")); expect(programDayOn(readActiveProgram(h)!, sunday)?.name).toBe("Race day");
  });
});

describe("after a week that was not run", () => {
  const TITLE = "You missed last week's long run", doc = race("2027-02-22", 9), SAVED = "training-plan-saved";
  const week = () => readActiveProgram(h)!.race!.dates.filter((d) => d.date >= "2027-03-08" && d.date < "2027-03-15").reduce((sum, d) => sum + (d.metres ?? 0), 0);
  /** The first week was run as asked, the second was not run at all. */
  const firstWeek = () => { for (const { date, metres } of doc.race!.dates.filter((d) => d.date < "2027-03-01")) db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "run", start_time: `${date}T15:00:00Z`, end_time: `${date}T16:00:00Z`, tz: "America/New_York", distance_m: metres, request_id: `watch:${date}` }); };
  it("holds the next one, says why, and keeps the plan as it was on request", async () => {
    put(doc); expect(week()).toBe(23_500); firstWeek();
    await openTrain(false); await sees(TITLE); await sees("This week stays at 20 km, and the plan builds up again from there."); expect(week()).toBe(20_000);
    (await button("Keep my plan")).focus(); await tap("Keep my plan"); await waitFor(() => expect(readActiveProgram(h)!.race!.dates).toEqual(doc.race!.dates)); expect(screen.queryByText(TITLE)).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Your plan is as it was."));
  });
  it("never writes over what the person chose on another phone", async () => {
    put(doc); firstWeek(); writeAccountItem(h, SAVED, JSON.stringify({ rev: 1, program: JSON.stringify(doc), week: null }));
    account = { rev: 2, program: LIFTS, week: null }; await openTrain(false); await waitFor(() => expect(readActiveProgram(h)).toEqual(LIFTS)); expect([sent, screen.queryByText(TITLE), readAccountItem(h, "training-plan-other")]).toEqual([[], null, null]);
  });
  it("leaves the plan alone while the account can't be asked", async () => {
    put(doc); firstWeek(); const ask = vi.fn((): Response => { throw new TypeError("Failed to fetch"); }), answers = globalThis.fetch;
    vi.stubGlobal("fetch", (async (to: RequestInfo | URL, init?: RequestInit) => (String(to) === "/api/training/plan" ? ask() : answers(to, init))) as typeof fetch);
    await openTrain(false); await waitFor(() => expect(ask).toHaveBeenCalled()); await act(async () => { await new Promise((done) => setTimeout(done, 50)); }); expect([week(), screen.queryByText(TITLE)]).toEqual([23_500, null]);
  });
  it("says so when the phone has no room to keep the plan as it was", async () => {
    put(doc); firstWeek(); await openTrain(false); await sees(TITLE);
    const write = Storage.prototype.setItem, full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) { if (k.endsWith(PROGRAM_DOC_KEY)) throw new DOMException("full", "QuotaExceededError"); write.call(this, k, v); });
    await tap("Keep my plan"); await sees(/^This phone could not store the change\. Free some space and try again\. This week stays at 20 km/); expect(week()).toBe(20_000);
    full.mockRestore(); await tap("Keep my plan"); await waitFor(() => expect(week()).toBe(23_500));
  });
});
