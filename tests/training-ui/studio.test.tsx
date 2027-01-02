// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntervalTimer from "@/components/training/IntervalTimer";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { writeAccountItem } from "@/lib/device/account-storage";
import { keepIntervalState, keepPlanDate, readPlanDate, rememberTrainingPrefs } from "@/lib/training/device-prefs";
import { localIsoDate } from "@/lib/settings/date";
import { shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { FakeContext, useFakeMusic } from "@/tests/fixtures/fake-music";
import { addLater, addSet, button, chooseExercise, clock, db, EFFORT, figures, finishedLift, finishLift, gone, h, held, inputVal, lift, live, noBtn, noText, openTrain, pickUp, record, recorded as reviewed, reopen, SAVED, seedSession, sees, sets,
  setUp, signal, sync, tabletBegin, tap, type, USER_ID, wait } from "./_harness";

setUp({ quiet: true });
const STALE_TAP = /^This changed (in another tab|on your other device)/;

describe("RestPanel", () => {
  it("counting down: shows the time left outside any live region, and adds 30 seconds or goes straight on", async () => {
    await lift(); await addSet();
    const timer = await screen.findByRole("timer", { name: "Rest left" });
    expect(timer.textContent).toBe("1:30"); expect(timer.closest("[aria-live],[role=status],[role=alert]")).toBeNull();
    await tap("+30 s, add 30 seconds of rest");
    await screen.findByText("2:00"); expect((await live()).rest?.seconds).toBe(120);
    await tap("Skip rest"); await sees("Set 2"); expect((await live()).rest).toBeNull();
  });
  it("over: says it once and offers to put the panel away", async () => {
    await lift(); await addSet(); await wait(2);
    await sees("Rest is over."); await sees("Time to lift");
    await tap("Hide"); await gone("Time to lift");
  });
  it("effort saved: reps left in the tank become the effort of the set just done", async () => {
    await lift(); await addSet();
    const ask = await screen.findByRole("group", { name: "How many more reps could you have done?" });
    expect(within(ask).getAllByRole("button")).toHaveLength(5);
    await tap("2 more reps"); await sees("2 more reps left. Effort 8 saved with the set.");
    expect((await sets()).map((s) => [s.reps, s.rpe, s.done])).toEqual([[5, 8, true]]);
    expect((await button("2 more reps")).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the tone at the end of a rest", () => {
  const vibrate = vi.fn(() => true), settled = () => act(() => new Promise((r) => setTimeout(r, 50)));
  const over = async (minutes: number) => { await wait(minutes); await sees("Rest is over."); await settled(); return [FakeContext.notes, vibrate.mock.calls.length]; };
  beforeEach(() => { useFakeMusic(); vibrate.mockClear(); Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate }); });
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "vibrate"); });
  it("is heard and felt once, and again only for a rest made longer", async () => {
    await lift(); await addSet(); await settled(); expect(FakeContext.notes).toEqual([]);
    expect(await over(1.5)).toEqual([[880], 1]); expect(await over(1.51)).toEqual([[880], 1]);
    await tap("2 more reps"); await sees(/Effort 8 saved/); await settled(); expect(FakeContext.notes).toEqual([880]);
    await tap("+30 s, add 30 seconds of rest"); await gone("Time to lift"); expect(await over(2.02)).toEqual([[880, 880], 2]);
  });
  it("is not made up for when the phone was locked and the rest ended a while ago", async () => {
    await lift(); await addSet(); expect(await over(1.6)).toEqual([[], 0]);
  });
  it("is left to the tab that was tapped last", async () => {
    await lift(); await addSet(); rememberTrainingPrefs(h, { soundTab: "another tab" }); expect(await over(1.5)).toEqual([[], 0]);
  });
  it("waits for no one who paused the lift", async () => {
    await lift(); await addSet(); await tap("Pause"); await button("Resume"); noBtn(/^Sound/); expect(await over(1.5)).toEqual([[], 0]);
  });
  it("can be turned off, which is remembered, and is heard once when it is turned on", async () => {
    // Its words change with it, so it is no pressed button too: "Sound off, not pressed" would say the opposite.
    await lift(); await addSet(); await tap("Sound on"); expect((await button("Sound off")).hasAttribute("aria-pressed")).toBe(false);
    await reopen(); await button("Sound off"); expect(await over(1.5)).toEqual([[], 0]);
    await tap("Sound off"); await button("Sound on"); await settled(); expect(FakeContext.notes).toEqual([880]);
  });
  it("asks for a tap when the page was loaded again, because it cannot be heard yet", async () => {
    await lift(); await addSet(); rememberTrainingPrefs(h, { soundTab: "the page before" }); cleanup(); await pickUp("phone"); await openTrain(false);
    await tap("Tap for sound"); await button("Sound on"); await settled(); expect(FakeContext.notes).toEqual([880]);
  });
  it("says so when another tab takes the sound, and a tap anywhere brings it back", async () => {
    await lift(); await addSet(); const told = () => act(() => { window.dispatchEvent(new StorageEvent("storage")); });
    rememberTrainingPrefs(h, { soundTab: "another tab" }); told(); await button("Tap for sound");
    fireEvent.click(screen.getByRole("timer", { name: "Rest left" })); await button("Sound on");
    rememberTrainingPrefs(h, { sound: false }); told(); await button("Sound off");
  });
  it("leaves the lift itself no button: a tap handler on it would read the whole screen out as one", async () => {
    await lift(); expect(document.querySelector<HTMLElement>(".lift-studio")!.onclick).toBeNull();
  });
});

describe("two quick answers to how many more reps", () => {
  it.each([[["2 more reps", "2 more reps"]], [["1 more rep", "2 more reps"]]])(
    "%s keep the last one and blame nobody", async (names) => {
      await lift(); await addSet(); const taps = []; for (const name of names) taps.push(await button(name));
      taps.forEach((tapped) => fireEvent.click(tapped)); await sees("2 more reps left. Effort 8 saved with the set.");
      await waitFor(async () => expect((await sets()).map((s) => s.rpe)).toEqual([8])); await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(screen.queryByRole("alert")).toBeNull();
    });
  it("still leave a figure that was changed elsewhere in between", async () => {
    await lift(); await addSet(); const first = await button("2 more reps"); const { id, sets: [set] } = await live();
    await record(id, { type: "set_update", setId: set.id, baseRev: set.rev, patch: { rpe: 5 } }); fireEvent.click(first);
    await sees(STALE_TAP); expect((await sets()).map((s) => s.rpe)).toEqual([5]);
  });
});

describe("a lift that changed under the screen", () => {
  it("says every recorded set in words of its own, or a screen reader reads out only the first", async () => {
    const heard = (text: string, then = "Rest started, 1 min 30 s.") => waitFor(() => expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain(`${text} ${then}`));
    await lift("Split squat"); await tap("Complete set 1, left"); await heard("Split squat, set 1, left recorded.", "Now the right side.");
    clock(1); await tap("Complete set 1, right"); await heard("Split squat, set 1, right recorded.");
    await tap("Switch or add exercise"); await chooseExercise("Row"); clock(2); await tap("Complete set 1"); await heard("Row, set 1 recorded.");
    clock(3); await tap("Add for later"); await tap("Complete Set 2 of Row"); await heard("Set recorded: Row, set 2.");
  });
  it("says a set again when it is removed and recorded once more", async () => {
    await lift(); await addSet(); const words = "Squat, set 1 recorded. Rest started, 1 min 30 s.";
    const line = await waitFor(() => { const at = screen.getAllByRole("status").find((s) => s.textContent === words); expect(at).toBeTruthy(); return at!; });
    const seen = new Set<string | null>(); const watch = new MutationObserver(() => { seen.add(line.textContent); }); watch.observe(line, { childList: true, characterData: true, subtree: true });
    await tap("Correct Set 1 of Squat"); await tap("Remove Set 1 of Squat"); clock(1); await tap("Complete set 1"); await button("Complete set 2");
    await waitFor(() => expect([...seen]).toEqual(["", words])); watch.disconnect();
  });
  it("records no extra set when another tab recorded the one on the button", async () => {
    await lift(); await figures("60", "5"); await sees(SAVED); // nothing left to send, so nothing redraws the screen
    const { id } = await live(); const setId = crypto.randomUUID();
    await record(id, { type: "set_add", setId, exercise: "Squat", fields: { reps: 8 } });
    await tap("Complete set 1"); await waitFor(async () => expect((await sets()).map((s) => s.reps)).toEqual([8]));
    await sees(/^Another tab|changed/);
  });
  it("records nothing when it was paused meanwhile", async () => {
    await lift(); await figures("60", "5"); await sees(SAVED); await record((await live()).id, { type: "pause" });
    await tap("Complete set 1"); await sees("The lift is paused. Resume it to record the set."); expect(await sets()).toEqual([]);
  });
  it.each([["", false], [", also after 30 more seconds", true]])("asks nothing about a removed set%s", async (_, longer) => {
    await lift(); await addSet(); await button("2 more reps");
    if (longer) { await tap("+30 s, add 30 seconds of rest"); await screen.findByText("2:00"); await button("2 more reps"); }
    await tap("Correct Set 1 of Squat"); await tap("Remove Set 1 of Squat"); await waitFor(() => noBtn("2 more reps"));
  });
});

const seededRoutine = async (...names: string[]) => {
  const session = await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: "Legs" } },
    ...names.map((exercise) => ({ type: "set_add" as const, setId: crypto.randomUUID(), exercise }))]);
  await openTrain(); return session.id;
};
const row = async (n = 0) => (await sets())[n];

describe("a tap names one set of one side", () => {
  it("is refused when another tab swapped the set before it, though the count is the same", async () => {
    await lift(); await addSet(); await sees(SAVED); await wait(1); const [{ id: old, rev }, { id }] = [await row(), await live()];
    await figures("60", "4"); await act(() => new Promise((done) => setTimeout(done, 50))); // a late sync redraws the screen once; the tap must come after it
    const shown = await button("Complete set 2");
    await record(id, { type: "set_remove", setId: old, baseRev: rev });
    await record(id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat", fields: { reps: 9 } });
    fireEvent.click(shown); await sees(STALE_TAP); expect((await sets()).filter((s) => !s.removedAt).map((s) => s.reps)).toEqual([9]);
  });
  it("is refused when another tab moved the last set to the side on the button", async () => {
    await lift(); await figures("60", "5"); await tap("Bodyweight, sides and rest"); await tap("Left");
    await tap("Complete set 1, left"); await button("Complete set 1, right"); await sees(SAVED); await wait(1);
    const { id, rev } = await row(); const sessionId = (await live()).id;
    const shown = await button("Complete set 1, right");
    await record(sessionId, { type: "set_update", setId: id, baseRev: rev, patch: { side: "right" } });
    // Tap the displayed control synchronously, before another async lookup can redraw it.
    expect(shown.isConnected).toBe(true); expect(shown.textContent).toBe("Complete set 1, right");
    fireEvent.click(shown); await sees(STALE_TAP); expect(await sets()).toHaveLength(1);
  });
  it("is refused when another tab added the set while the routine's empty one waited", async () => {
    const id = await seededRoutine("Squat"); await button("Complete set 1"); await figures("60", "5"); await sees(SAVED);
    await act(() => new Promise((done) => setTimeout(done, 50))); // the opening sync redraws the screen once; the tap must come after it
    const shown = await button("Complete set 1");
    await record(id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat", fields: { reps: 9 } });
    expect(shown.textContent).toBe("Complete set 1"); fireEvent.click(shown); await sees(STALE_TAP); expect((await sets()).map((s) => [s.reps, s.done])).toEqual([[null, false], [9, false]]);
  });
});

describe("a lift that is not running", () => {
  it("takes no effort, rest or correction from a screen that has not heard of the pause", async () => {
    await lift(); await addSet(); await sees(SAVED); await tap("Correct Set 1 of Squat");
    await record((await live()).id, { type: "pause" }); const before = await live();
    // Found first, then tapped in one go: the first refusal tells the screen about the pause, and a slow lookup would let it close the correction.
    const taps = []; for (const name of ["2 more reps", "Skip rest", "+30 s, add 30 seconds of rest", "Remove Set 1 of Squat"]) taps.push(await button(name));
    taps.forEach((tapped) => fireEvent.click(tapped));
    await waitFor(() => noBtn("Skip rest")); await sees("Resume the lift to record the next set.");
    const now = await live(); expect([now.sets, now.rest]).toEqual([before.sets, before.rest]);
    const correct = await button("Correct Set 1 of Squat"); await waitFor(() => expect(correct.getAttribute("aria-busy")).toBeNull());
    fireEvent.click(correct); await waitFor(() => noBtn("Correct Set 1 of Squat")); // Stays with its reason until it is closed.
  });
  it("closes a correction that was open when it was paused, and leaves it closed on resume", async () => {
    await lift(); await addSet(); await sees(SAVED); await tap("Correct Set 1 of Squat"); await button("Remove Set 1 of Squat");
    await tap("Pause"); await waitFor(() => noBtn("Remove Set 1 of Squat")); noBtn("Save set"); noBtn("Mark as not done");
    await tap("Resume"); await button("Correct Set 1 of Squat"); await button("Complete set 2"); noBtn("Save set");
  });
  it("takes no set after another tab finished it", async () => {
    await lift(); await addSet(); await sees(SAVED); await wait(5); await figures("60", "4");
    await record((await live()).id, { type: "finish", baseRev: 1 });
    await tap("Complete set 2"); await waitFor(() => noBtn("Complete set 2"));
    expect((await held())[0].session.sets.map((s) => s.reps)).toEqual([5]);
  });
});

describe("the rest belongs to the set that started it", () => {
  it("rates that set after another one without rest, 30 more seconds and a reload", async () => {
    await lift(); await addSet(); await tap("Switch or add exercise"); await chooseExercise("Row"); await wait(0.5);
    await tap("Bodyweight, sides and rest"); await tap("Off"); type("Reps", "9"); await tap("Complete set 1"); await button("Complete set 2");
    await tap("+30 s, add 30 seconds of rest"); await waitFor(async () => expect((await live()).rest?.setId).toBeNull()); await reopen();
    await sees("Squat, set 1: how many more could you have done?"); await tap("2 more reps");
    await waitFor(async () => expect((await sets()).map((s) => [s.exercise, s.rpe])).toEqual([["Squat", 8], ["Row", null]]));
  });
});

describe("a rest that another tab replaced", () => {
  it.each(["Skip rest", "+30 s, add 30 seconds of rest"])("is left as it is by %s on the one before it", async (name) => {
    await lift(); await addSet(); await sees(SAVED); await wait(0.5); const { id } = await live(); const setId = crypto.randomUUID();
    const tapped = await button(name);
    await record(id, { type: "set_add", setId, exercise: "Squat", fields: { reps: 6 } }); await record(id, { type: "set_complete", setId, baseRev: 1, restSeconds: 90 });
    const { rest } = await live(); fireEvent.click(tapped); await screen.findByText("1:30"); await wait(0.6); expect(rest?.setId).toBe(setId); expect((await live()).rest).toEqual(rest);
  });
  it("is not ended either when the same set was undone and completed again", async () => {
    await lift(); await addSet(); await sees(SAVED); const skip = await button("Skip rest");
    const { id, sets: [{ id: setId, rev }] } = await live(); clock(1);
    await record(id, { type: "set_update", setId, baseRev: rev, patch: { done: false } });
    await record(id, { type: "set_complete", setId, baseRev: rev + 1, restSeconds: 90 });
    const { rest } = await live(); fireEvent.click(skip); await screen.findByText("1:30"); expect((await live()).rest).toEqual(rest);
  });
});

describe("the keyboard's place in a live lift", () => {
  const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
  const press = async (name: string) => { const b = await button(name); b.focus(); expect(document.activeElement).toBe(b); fireEvent.click(b); };
  const lands = (name: string) => waitFor(() => expect(at()).toBe(name));
  it("goes to the set's own button when it is completed, corrected or undone, and to the next set when it is removed", async () => {
    await lift(); await addLater(); await press("Complete Set 1 of Squat"); await lands("Correct Set 1 of Squat");
    await tap("Correct Set 1 of Squat"); await press("Save set"); await lands("Correct Set 1 of Squat");
    await tap("Correct Set 1 of Squat"); await press("Mark as not done"); await lands("Correct Set 1 of Squat");
    await tap("Correct Set 1 of Squat"); await press("Remove Set 1 of Squat"); await lands("Next: set 1");
  });
  it("opens a correction again at once from the set as it is now", async () => {
    await lift(); await addSet(); await tap("Correct Set 1 of Squat"); await press("Save set"); await lands("Correct Set 1 of Squat");
    await tap("Correct Set 1 of Squat"); await press("Remove Set 1 of Squat"); await lands("Next: set 1"); noText(STALE_TAP); expect(await sets()).toMatchObject([{ removedAt: expect.any(String) }]);
  });
  it("goes to the next set when the rest is put away, and stays with someone who has moved on", async () => {
    await lift(); await addSet(); await press("Skip rest"); await lands("Next: set 2");
    clock(1); await tap("Complete set 2"); const skip = await button("Skip rest"); skip.focus(); fireEvent.click(skip);
    screen.getByLabelText("Reps").focus(); await gone("Rest left"); await gone("Skip rest"); expect(document.activeElement).toBe(screen.getByLabelText("Reps"));
  });
  it("goes to the note that the lift is paused when another movement is opened then", async () => {
    await lift(); await addSet(); await tap("Switch or add exercise"); await chooseExercise("Row"); await tap("Pause"); await button("Resume");
    await press("Open Squat"); await lands("Resume the lift to record the next set.");
  });
  it("goes to the first exercise that Show all adds", async () => {
    await openTrain(); await tap("Start lift"); const all = (await screen.findByRole("button", { name: /^Show all/ })).textContent!;
    const seen = document.querySelectorAll(".lift-grid button").length; await press(all); expect(document.activeElement).toBe(document.querySelectorAll(".lift-grid button")[seen]);
  });
  it.each(["Reset", "Next phase"])("goes to Start when %s clears the interval timer", async (name) => {
    render(<IntervalTimer h={h} sessionId="s" workSeconds={30} restSeconds={0} totalRounds={1} includeReady={false} />);
    await tap("Start interval"); await press(name); expect(at()).toBe("Start interval");
  });
  it("a key that is held, or pressed twice, does not press the button that took the focus", async () => {
    render(<IntervalTimer h={h} sessionId="s" workSeconds={30} restSeconds={0} totalRounds={1} includeReady={false} />);
    // False when the browser was told not to press the button.
    const works = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement!, init), later = () => new Promise((r) => setTimeout(r, 450));
    await tap("Start interval"); await press("Reset"); expect(at()).toBe("Start interval");
    expect([works({ key: "Enter" }), works({ key: " " }), works({ key: "Enter", repeat: true })]).toEqual([false, false, false]);
    await later(); expect(works({ key: "Enter", repeat: true })).toBe(false); expect([works({ key: "Enter" }), works({ key: "Enter", repeat: true })]).toEqual([true, true]);
    await tap("Start interval"); await press("Reset"); expect([works({ key: "Tab" }), works({ key: "Enter" })]).toEqual([true, true]);
  });
  it.each([["Next phase", true], ["Another button", false]])("the interval timer runs out while %s has the focus", async (name, moves) => {
    render(<><button>Another button</button><IntervalTimer h={h} sessionId="s" workSeconds={30} restSeconds={0} totalRounds={1} includeReady={false} /></>);
    await tap("Start interval"); (await button(name)).focus(); clock(1); await button("Start interval"); expect(at()).toBe(moves ? "Start interval" : name);
  });
  it("goes on when the change moves the set to another list", async () => {
    await lift(); await addSet(); await tap("Correct Set 1 of Squat"); type("Exercise", "Front squat"); await press("Save set"); await button("Open Front squat"); await lands("Next: set 1");
  });
  it("goes to Correct details when a set of a finished lift is renamed", async () => {
    await finishedLift(); await tap("Correct Set 1 of Squat"); type("Exercise", "Front squat"); await press("Save set"); await button("Correct Set 1 of Front squat"); await lands("Correct details");
  });
  it("goes to Correct details when a set of a finished lift is removed", async () => {
    await finishedLift(); await tap("Correct Set 1 of Squat"); await press("Remove Set 1 of Squat"); await lands("Correct details");
  });
});

describe("ExercisePicker", () => {
  it("opens with a short look at the library, shows all of it on request, and starts the one tapped", async () => {
    await openTrain(); await tap("Start lift");
    const pictures = () => screen.getByRole("group", { name: "First exercise" }).querySelectorAll(".lift-grid li").length;
    await screen.findByLabelText("Exercise"); expect(pictures()).toBe(8); noBtn("Use this exercise");
    await tap(/^Show all \d+$/); expect(pictures()).toBeGreaterThan(40);
    await tap("Pull"); expect(pictures()).toBeLessThanOrEqual(8);
    type("Exercise", "bent row"); expect(pictures()).toBe(1);
    await tap(/^Dumbbell bent-over row/); await screen.findByRole("heading", { name: "Dumbbell bent-over row" });
    expect((await live()).status).toBe("active");
  });
  it("shows what a gym has first to someone on a gym program, and steps the weight as a machine does", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", equipment: "gym" })));
    await openTrain(); await tap("Start lift"); await screen.findByLabelText("Exercise"); await tap("Pull");
    expect([...screen.getByRole("group", { name: "First exercise" }).querySelectorAll(".lift-grid li")].slice(0, 6).map((li) => li.textContent))
      .toEqual(["Lat pulldownCable", "Seated cable rowCable", "Barbell rowBarbell", "Cable face pullCable", "Cable biceps curlCable", "Dumbbell bent-over rowDumbbells"]);
    await tap(/^Lat pulldown/); await screen.findByRole("heading", { name: "Lat pulldown" }); type(/^Weight/, "100"); await tap("More weight"); expect(inputVal(/^Weight/)).toBe("110");
  });
  it("takes any typed name and never lends it another movement's picture", async () => {
    await openTrain(); await tap("Start lift"); await screen.findByLabelText("Exercise");
    type("Exercise", "Zercher carry"); await sees(/^Not in the library/); await chooseExercise("Zercher carry");
    const stage = await screen.findByRole("region", { name: "Current exercise" });
    expect(within(stage).queryByRole("img")).toBeNull(); expect(stage.querySelector("video")).toBeNull();
  });
});

describe("SetConsole", () => {
  it("does not transfer a press to the other side when the console redraws", async () => {
    await lift(); await figures("60", "5"); await tap("Bodyweight, sides and rest"); await tap("Left");
    const control = await button("Complete set 1, left");
    control.focus(); fireEvent.pointerDown(control);
    await tap("Right"); expect(await button("Complete set 1, right")).toBe(control);
    fireEvent.pointerUp(control); fireEvent.click(control, { detail: 1 });
    await sees(/^The set changed. Nothing was logged/);
    expect(await sets()).toHaveLength(0);
    fireEvent.pointerDown(control); fireEvent.click(control, { detail: 1 });
    await button("Complete set 1, left");
    expect((await sets()).map(s => s.side)).toEqual(["right"]);
    expect(document.activeElement).toBe(control);
  });
  it("keeps assistive clicks independent of a cancelled pointer gesture", async () => {
    await lift(); await figures("60", "5"); await tap("Bodyweight, sides and rest"); await tap("Left");
    const control = await button("Complete set 1, left");
    fireEvent.pointerDown(control); fireEvent.pointerLeave(control);
    await tap("Right"); await tap("Complete set 1, right");
    await button("Complete set 1, left");
    expect((await sets()).map(s => s.side)).toEqual(["right"]);
  });
  it("steps weight and reps by thumb and records what it shows", async () => {
    await lift(); await figures("60", "5"); await tap("More weight"); await tap("Fewer reps");
    const load = Number(inputVal("Weight")); expect(load).toBeGreaterThan(60); expect(inputVal("Reps")).toBe("4");
    await tap("Complete set 1"); await button("Complete set 2");
    expect((await sets()).map((s) => [s.load, s.reps])).toEqual([[load, 4]]);
  });
  it("names the side it will record, and refuses an effort outside 1 to 10 in words", async () => {
    await lift(); await figures("60", "5"); await tap("Bodyweight, sides and rest");
    await tap("Left"); await button("Complete set 1, left");
    type(EFFORT, "11"); expect((await button(/^Complete set 1/) as HTMLButtonElement).disabled).toBe(true);
    await sees(/^Effort: /);
  });
  it("puts the set away while the lift is paused and brings it back on resume", async () => {
    await lift(); await tap("Pause"); await sees("Resume the lift to record the next set."); noBtn(/^Complete set/);
    await tap("Resume"); await button("Complete set 1"); noText("Resume the lift to record the next set.");
  });
});

describe("a movement that is done one side at a time", () => {
  const recorded = async () => (await sets()).map((s) => [s.side, s.load, s.reps]);
  const nextLift = async (exercise: string) => { await finishLift(30); await sees(SAVED); await tap("Close"); await tap("Start lift"); await chooseExercise(exercise); };
  it("asks for left, then right with the same figures, and rests only after both", async () => {
    await lift("Dumbbell split squat"); await sees("Set 1, left"); await figures("40", "8"); await tap("Complete set 1, left");
    await button("Complete set 1, right"); await sees("Set 1, right"); expect([inputVal("Weight"), inputVal("Reps"), (await live()).rest]).toEqual(["40", "8", null]);
    clock(1); await tap("Complete set 1, right"); await button("Complete set 2, left"); await sees("Next: set 2, left"); expect((await live()).rest?.seconds).toBe(90);
    // Going on before the rest is over ends it: no clock of the last set runs on beside the next one.
    clock(2); await tap("Complete set 2, left"); await button("Complete set 2, right"); expect((await live()).rest).toBeNull();
    expect(await recorded()).toEqual([["left", 40, 8], ["right", 40, 8], ["left", 40, 8]]);
  });
  it("goes on with the side that is missing after another exercise, and the list says which", async () => {
    await lift("Split squat"); type("Reps", "8"); await tap("Complete set 1, left"); await button("Complete set 1, right");
    await tap("Switch or add exercise"); await chooseExercise("Row"); await sees("right side to do");
    await tap("Continue Split squat"); clock(1); await tap("Complete set 1, right"); await button("Complete set 2, left");
    await tap("Switch or add exercise"); await button("Open Split squat"); noText(/side to do/);
  });
  it("takes sides off for that exercise only, and keeps them off in the next lift", async () => {
    await lift("Split squat"); await tap("Bodyweight, sides and rest"); await sees("Rest after both sides"); await tap("Both"); type("Reps", "8"); await tap("Complete set 1"); await button("Complete set 2");
    expect([(await live()).rest?.seconds, await recorded()]).toEqual([90, [[null, null, 8]]]);
    await nextLift("Split squat"); await button("Complete set 1"); await tap("Switch or add exercise"); await chooseExercise("Reverse lunge"); await button("Complete set 1, left");
  });
  it("keeps its sides over figures of a time when both were one set, and rests after a waiting set of the second side", async () => {
    await lift("Dumbbell split squat"); await tap("Bodyweight, sides and rest"); await tap("Both"); await figures("40", "8"); await tap("Complete set 1"); await button("Complete set 2");
    await nextLift("Dumbbell split squat"); await tap("Bodyweight, sides and rest"); await tap("Left"); await tap("Use these figures"); expect([inputVal("Weight"), inputVal("Reps")]).toEqual(["40", "8"]);
    await tap("Complete set 1, left"); await button("Complete set 1, right"); clock(33); await tap("Add for later"); await button("Complete set 2, left");
    const now = async () => (await held()).find((e) => e.session.status === "active")!.session; expect((await now()).rest).toBeNull();
    await tap("Complete Set 1, right of Dumbbell split squat"); await waitFor(async () => expect((await now()).rest?.seconds).toBe(90));
  });
  it("leaves a name the library does not know as it was", async () => {
    await lift("Bulgarian split squat"); await button("Complete set 1"); expect(inputVal("Weight")).toBe("");
    await tap("Bodyweight, sides and rest"); await sees("Rest after each set"); await tap("Bodyweight"); expect(inputVal("Added weight (optional)")).toBe("");
    await tap("Left"); await tap("Complete set 1, left"); await button("Complete set 1, right"); expect((await live()).rest?.seconds).toBe(90);
  });
});

describe("a bodyweight movement", () => {
  it("asks for reps only, and one tap adds a weight, which stays while it is typed again", async () => {
    await lift("Pike push-up"); const add = await button("Add weight"); expect([screen.queryByLabelText(/weight/i), screen.queryByRole("group", { name: "Unit" })]).toEqual([null, null]);
    type("Reps", "9"); await tap("Complete set 1"); await button("Complete set 2"); await sees("bodyweight, 9 reps");
    add.focus(); fireEvent.click(add); expect(document.activeElement?.getAttribute("aria-label")).toBe("More weight");
    await tap("kg"); for (const text of ["5", "", "7.5"]) type("Added weight (optional)", text);
    clock(2); await tap("Complete set 2"); await button("Complete set 3"); expect((await sets()).map((s) => [s.bodyweight, s.load, s.unit])).toEqual([[true, null, null], [true, 7.5, "kg"]]);
  });
});

describe("LiveLift with a plan", () => {
  it("three sets for each side are the three sets of the plan", async () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: localIsoDate(new Date()) }), day = doc.days[1], [split] = day.exercises;
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: day.name } }, ...[split, "Row"].map((exercise) => ({ type: "set_add" as const, setId: crypto.randomUUID(), exercise }))]);
    await openTrain(); await screen.findByRole("heading", { name: split }); await sees("Set 1 of 3, left"); type("Weight", "30");
    for (let n = 1; n <= 3; n += 1) {
      await wait(n * 3); await tap(`Complete set ${n}, left`); await button(`Complete set ${n}, right`); noBtn(/^Next up/); noText(/sets done$/);
      await wait(n * 3 + 1); await tap(`Complete set ${n}, right`); await button(`Complete set ${n + 1}, left`);
    }
    await sees("All 3 sets done"); await tap("Next up: Row"); await sees("3 sets done"); await button(`Open ${split}`);
    await finishLift(45, /^3 sets are done, 1 exercise not started/); expect(reviewed("Sets done")).toBe("3"); const figures = await waitFor(() => { const all = document.querySelectorAll(".finish-figures li"); expect(all).toHaveLength(3); return all; });
    expect([...figures].map((x) => x.textContent)).toEqual(["45min", "3sets", "1,080 lblifted"]); // 6 reps, the least of this week, six times.
  });
  it.each([[[8, 9, 8], "Your lowest set was 8 reps. Try 9 in every set.", "Use 9 reps", "9", null], [[10, 10, 10], "You reached 10 reps in every set. Try Single-leg glute bridge, or add 5 lb.", "Add 5 lb", "8", "5"]] as const)(
    "after bodyweight sets of %s and a fresh normal recovery check, a one-off lift can use the suggestion", async (reps, words, name, asked, added) => {
      const doc = buildProgramFromTemplate("strength-foundation", { today: shiftCalendarDay(localIsoDate(new Date()), -8), equipment: "bodyweight" }), exercise = "Glute bridge"; // Week 2 asks for 3 × 8–10.
      writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc)); const title = { type: "details" as const, baseRev: 1, patch: { title: doc.days[0].name } };
      const { id } = await seedSession("lift", () => [title, ...reps.flatMap((n) => { const setId = crypto.randomUUID();
        return [{ type: "set_add" as const, setId, exercise, fields: { reps: n, bodyweight: true } }, { type: "set_complete" as const, setId, baseRev: 1 }]; })]);
      clock(10); await record(id, { type: "finish", baseRev: 2 }); await sync();
      await seedSession("lift", () => [title, { type: "set_add" as const, setId: crypto.randomUUID(), exercise, fields: { bodyweight: true } }]);
      const original = globalThis.fetch;
      let minutes = 300;
      globalThis.fetch = async (url, init) => String(url).startsWith("/api/health/daily?")
        ? Response.json({ days: [{ local_date: localIsoDate(new Date()), morning: { minutes } }], sources: [] }) : original(url, init);
      await openTrain(); await sees(/Under six hours/); await screen.findByRole("region", { name: "Last time" });
      noBtn(name); noBtn("Use these figures"); noText(words);
      minutes = 480; fireEvent.focus(window);
      await sees(words); await tap(name); expect([inputVal("Reps"), added && inputVal("Added weight (optional)")]).toEqual([asked, added]);
    });
  it("a timed circuit asks for no side, so three rounds are three sets, and a side picked by hand still works", async () => {
    const doc = buildProgramFromTemplate("express-25", { today: "2026-12-22", equipment: "bodyweight" })!, day = doc.days.find((d) => d.exercises.includes("Reverse lunge"))!;
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: day.name } }, { type: "set_add" as const, setId: crypto.randomUUID(), exercise: "Reverse lunge" }]);
    await openTrain(); await screen.findByRole("heading", { name: "Reverse lunge" }); type("Reps", "12");
    for (let n = 1; n <= 3; n += 1) { clock(n); await tap(`Complete set ${n}`); await button(`Complete set ${n + 1}`); }
    expect((await sets()).map((s) => s.side)).toEqual([null, null, null]);
    await tap("Bodyweight, sides and rest"); await tap("Left"); await button("Complete set 1, left");
  });
  it("the timer of an exercise that is over is ready again for the next one", async () => {
    const doc = buildProgramFromTemplate("express-25", { today: "2026-12-22" })!, day = doc.days.find((d) => d.guide.mode === "interval")!;
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const row = (exercise: string) => ({ type: "set_add" as const, setId: crypto.randomUUID(), exercise, fields: { reps: 6 } });
    const { id } = await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: day.name } }, row("Squat"), row("Bench")]);
    keepIntervalState(h, id, { phase: "work", round: 3, totalRounds: 3, workSeconds: 40, restSeconds: 20, phaseSeconds: 40, endsAt: new Date(Date.now() - 60_000).toISOString() });
    await openTrain(); await sees("DONE"); await tap(/^Start (Bench|Squat)$/); await sees("READY"); noText("DONE");
  });
  it("asks for the reps of the week the program is in", async () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: shiftCalendarDay(localIsoDate(new Date()), -8) });
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: doc.days[0].name } }, { type: "set_add" as const, setId: crypto.randomUUID(), exercise: "Goblet squat" }]);
    await openTrain(); await sees("3 × 8–10 · rest 90 s"); expect(inputVal("Reps")).toBe("8"); // Week 1 is 6–8.
  });
  it("a workout started early, across the end of a week, asks for what its own week asks for", async () => {
    const today = localIsoDate(new Date()), on = (n: number) => weekdayIndex(shiftCalendarDay(today, n));
    const doc = buildProgramFromTemplate("strength-foundation", { today: shiftCalendarDay(today, -6), days: 2, weekdays: [on(1), on(3)] });
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    await signal("offline"); await openTrain(); fireEvent.click(await within(await screen.findByRole("region", { name: "Your week" })).findByRole("button", { name: "Thu, 11, Full Body A, planned" })); await tap("Do it today"); await sees("3 × 8–10 · rest 90 s"); expect(inputVal("Reps")).toBe("8");
    expect(readPlanDate(h, (await live()).id)).toBe("2027-03-11"); await reopen(); await sees("3 × 8–10 · rest 90 s");
  });
  it("keeps to the day it counts for once the account has told of a lift that this phone did not hold, also offline", async () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-01", days: 2, weekdays: [1, 5] }), title = doc.days[1].name;
    const other = await tabletBegin(title); clock(40); await record(other.id, { type: "finish", baseRev: 2 }); await sync();
    Object.assign(db.sessions(USER_ID)[0], { started_at: "2027-03-06T15:00:00Z", ended_at: "2027-03-06T15:40:00Z" }); // Last Saturday, so this one is for the next.
    await pickUp("phone"); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const { id } = await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title } }, { type: "set_add" as const, setId: crypto.randomUUID(), exercise: "Goblet squat" }]);
    await openTrain(); await sees("3 × 8–10 · rest 90 s"); await waitFor(() => expect(readPlanDate(h, id)).toBe("2027-03-13"));
    await signal("offline"); await reopen(); await sees("3 × 8–10 · rest 90 s"); expect(inputVal("Reps")).toBe("8");
  });
  it("one that was started from its saved routine asks for what the day it counts for asks for", async () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: shiftCalendarDay(localIsoDate(new Date()), -6), days: 2, weekdays: [3, 5] });
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const { id } = await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: `${doc.name} · ${doc.days[0].name}` } }, { type: "set_add" as const, setId: crypto.randomUUID(), exercise: "Goblet squat" }]);
    await openTrain(); await sees("3 × 8–10 · rest 90 s"); keepPlanDate(h, id, "2027-03-18"); await reopen(); await sees("3 × 6–8 · rest 90 s"); // The day it was started for comes first.
  });
  it("offers the next movement when the planned sets are done, one left part way last, then the end of the workout", async () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: "2026-12-22" })!;
    const day = doc.days.find((d) => d.guide?.mode === "lift")!;
    const planned = day.guide!.mode === "lift" ? day.guide!.sets : 0;
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const row = (exercise: string, done: boolean) => {
      const setId = crypto.randomUUID();
      return [{ type: "set_add" as const, setId, exercise, fields: { reps: 6 } },
        ...(done ? [{ type: "set_complete" as const, setId, baseRev: 1 }] : [])];
    };
    await seedSession("lift", () => [{ type: "details" as const, baseRev: 1, patch: { title: day.name } },
      ...row("Bench", true), ...Array.from({ length: planned - 1 }, () => row("Squat", true)).flat()]);
    await openTrain(); await screen.findByRole("heading", { name: "Squat" });
    const bar = () => [...document.querySelectorAll(".lift-stage .step-bar > span")].map((x) => x.getAttribute("data-state"));
    await sees(`Set ${planned} of ${planned}`); expect(bar()).toEqual(["idle", "active"]); noBtn(/^Next up/);
    await tap(`Complete set ${planned}`); await sees(`All ${planned} sets done`);
    await tap("Next up: Bench"); await sees(`Next: set 2 of ${planned}`); expect(bar()).toEqual(["active", "done"]);
    for (let n = 2; n <= planned; n += 1) { await wait(n); await tap(`Complete set ${n}`); await button(`Complete set ${n + 1}`); }
    await tap("That's the workout. Finish"); await sees("Finish this lift?");
  });
});
