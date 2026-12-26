// @vitest-environment jsdom
/** Your agent: its goal for the person, its face, and the card that leads there from Settings. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentPage from "@/app/settings/agent/page";
import AgentCard from "@/components/settings/AgentCard";
import GoalPicker from "@/components/settings/GoalPicker";
import { agentLine, goalSummary } from "@/components/settings/goal-copy";
import { defaultSettings } from "@/lib/store";
import type { Goal, Settings } from "@/lib/types";

const controller = vi.hoisted(() => ({ state: null as unknown, asked: [] as unknown[] }));
vi.mock("@/components/settings/use-settings-controller", () => ({
  useSettingsController: (options: unknown) => { controller.asked.push(options); return controller.state; } }));
const day = (kcal: number) => ({ kcal, protein: 150, carbs: 200, fat: 70 });
type Write = (patch: object) => Promise<unknown>;
const open = (settings: Partial<Settings>, writeProfile: Write = async () => {}, writeAgent: Write = async () => {}, saveError: string | null = null) => {
  const plan = { training: day(2310), rest: day(1980), ...settings.activeTargetProfile } as Settings["activeTargetProfile"];
  controller.state = { settings: { ...defaultSettings(), ...settings, activeTargetProfile: plan }, writeProfile, writeAgent, saveError, clearSaveError: () => {} };
  return render(<AgentPage />);
};
const LOSING = { goal: "lose_fat", goalRateBpWeek: -50 } as const;
const row = (name: RegExp) => screen.getByRole("button", { name });
const pressed = (group: string) => [...screen.getByRole("group", { name: group }).querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent);
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { controller.asked = []; window.location.hash = ""; Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

describe("Your agent", () => {
  it("says its job with today's numbers, keeps its rows closed, and asks for no health days", () => {
    open(LOSING);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your agent");
    expect(screen.getByText("I help you lose fat. That is 2,310 kcal on training days and 1,980 on rest days.")).toBeTruthy();
    expect([row(/Its goal for you/), row(/How it talks/), row(/What it looks like/)].map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false", "false"]);
    expect([row(/Its goal for you/).textContent, screen.queryByRole("group"), controller.asked[0]])
      .toEqual(["Its goal for youLose fat, steady", null, { health: false }]);
  });
  it("opens at the goal from a link, and shows a new goal at the tap while it is still saving", async () => {
    window.location.hash = "#goal"; let land = () => {};
    const write = vi.fn(() => new Promise<void>((done) => { land = done; }));
    open(LOSING, write);
    expect([row(/Its goal for you/).getAttribute("aria-expanded"), document.activeElement?.id]).toEqual(["true", "goal"]);
    expect([pressed("Goal"), pressed("How fast")]).toEqual([["Lose fat"], ["Steady"]]);
    await act(async () => { tap("Gain muscle"); });
    expect(write).toHaveBeenCalledExactlyOnceWith({ goal: "gain_muscle", goalRateBpWeek: 20 });
    expect([pressed("Goal"), pressed("How fast"), document.querySelector(".dash-orbit [data-expression]")?.getAttribute("data-expression")])
      .toEqual([["Gain muscle"], ["Steady"], "act"]);
    expect(screen.getByText("I help you build muscle.")).toBeTruthy();
    await act(async () => { land(); });
    // The saved settings of this test never change, so the page is back at what is saved.
    expect(pressed("Goal")).toEqual(["Lose fat"]);
  });
  it("sends the goal with every pace, and goes back and says so when the save is refused", async () => {
    window.location.hash = "#goal"; const write = vi.fn(async () => { throw new Error("offline"); });
    open(LOSING, write);
    await act(async () => { tap("Slow"); });
    expect(write).toHaveBeenCalledExactlyOnceWith({ goal: "lose_fat", goalRateBpWeek: -25 });
    expect([pressed("How fast"), screen.getByRole("alert").textContent]).toEqual([["Steady"], expect.stringContaining("Couldn't save that change")]);
    tap("Steady"); expect(write).toHaveBeenCalledTimes(1);
  });
  it("goes back to the first goal when that is tapped while the second one is still saving", async () => {
    window.location.hash = "#goal";
    const write = vi.fn((_patch: object) => new Promise<void>(() => {}));
    open(LOSING, write);
    await act(async () => { tap("Gain muscle"); }); await act(async () => { tap("Lose fat"); });
    // Both are in line at the tap. When the second save goes out, the first one is what is saved: so it has to name the goal.
    expect([pressed("Goal"), write.mock.calls]).toEqual([["Lose fat"],
      [[{ goal: "gain_muscle", goalRateBpWeek: 20 }], [{ goal: "lose_fat", goalRateBpWeek: -50 }]]]);
  });
  it("shows a save that failed after the person left the screen it was made on", () => {
    open(LOSING, undefined, undefined, "Couldn't save that change"); expect(screen.getByRole("alert").textContent).toContain("Couldn't save that change");
  });
  it("promises a weekly change only while the pace is what sets the calories", () => {
    window.location.hash = "#goal"; const promise = () => screen.queryByText(/of your body weight lost each week/);
    open({ ...LOSING, restKcal: 1900 });
    expect([screen.getByText(/^The calories you set yourself stay the same\./), promise()]).toEqual([expect.anything(), null]);
    cleanup(); open({ ...LOSING, activeTargetProfile: { inputs: { goal: "lose_fat", goalRateBpWeek: 0 } } as Settings["activeTargetProfile"] });
    expect([screen.getByText(/Your health answers keep your calories/), promise()]).toEqual([expect.anything(), null]);
    cleanup(); open(LOSING); expect([screen.queryByText(/The calories you set yourself/), promise()]).toEqual([null, expect.anything()]);
  });
  it("lets a person hear each style before it is saved, and goes back when the save is refused", async () => {
    window.location.hash = "#style"; let refuse = () => {};
    const write = vi.fn(() => new Promise<void>((_done, no) => { refuse = () => no(new Error("offline")); }));
    open({ ...LOSING, dietPrefs: { flags: [] } }, undefined, write);
    expect([pressed("How it talks"), screen.getByText(/42 g of protein, with 78 g to go/).textContent]).toEqual([["Calm"], expect.stringContaining("Logged your lunch.")]);
    await act(async () => { tap("Direct"); });
    expect(write).toHaveBeenCalledExactlyOnceWith({ agentStyle: "direct" });
    expect([pressed("How it talks"), row(/How it talks/).textContent, screen.getByText(/42 g protein\. 78 g left/)]).toEqual([["Direct"], "How it talksDirect", expect.anything()]);
    await act(async () => { refuse(); });
    expect([pressed("How it talks"), screen.getByRole("alert").textContent]).toEqual([["Calm"], expect.stringContaining("Couldn't save that change")]);
  });
  it("shows what it gives a push on in the row, and sends the new list at a tap", async () => {
    window.location.hash = "#goal"; const write = vi.fn(async () => {});
    open({ ...LOSING, dietPrefs: { flags: [], agentFocus: ["protein", "quick"] } as Settings["dietPrefs"] }, undefined, write);
    expect([pressed("Give me an extra push on"), row(/Its goal for you/).textContent]).toEqual([["Protein", "Quick meals"], "Its goal for youLose fat, steady. Extra push: protein and quick meals"]);
    await act(async () => { tap("Low cost"); });
    await act(async () => { tap("Quick meals"); });
    expect(write.mock.calls).toEqual([[{ agentFocus: ["quick", "spend"] }], [{ agentFocus: ["protein"] }]]);
  });
  it("saves how it talks while a goal is still on its way, and keeps the goal on the screen", async () => {
    window.location.hash = "#style"; const writeAgent = vi.fn(async () => {});
    open(LOSING, () => new Promise<void>(() => {}), writeAgent);
    fireEvent.click(row(/Its goal for you/)); await act(async () => { tap("Gain muscle"); }); await act(async () => { tap("Direct"); });
    expect([writeAgent.mock.calls, pressed("Goal")]).toEqual([[[{ agentStyle: "direct" }]], ["Gain muscle"]]);
  });
  it("offers and names no pace while the health answers hold it, also for a goal that is still being saved", async () => {
    window.location.hash = "#goal";
    open({ ...LOSING, activeTargetProfile: { inputs: { goal: "lose_fat", goalRateBpWeek: 0 } } as Settings["activeTargetProfile"] }, () => new Promise<void>(() => {}));
    const shown = () => [row(/Its goal for you/).textContent, screen.queryByText("How fast"), screen.queryByText(/Your health answers keep your calories/) !== null];
    expect(shown()).toEqual(["Its goal for youLose fat", null, true]);
    await act(async () => { tap("Gain muscle"); }); expect(shown()).toEqual(["Its goal for youGain muscle", null, true]);
    await act(async () => { tap("Maintain"); }); expect(shown()).toEqual(["Its goal for youMaintain", null, false]);
  });
  it("shows the faces, the app colours and the background behind the last row", () => {
    window.location.hash = "#look"; open(LOSING);
    expect([pressed("Face"), pressed("App colours"), screen.getByRole("radio", { name: "Black" }).getAttribute("aria-checked")])
      .toEqual([["Dash"], ["Wildtype"], "true"]);
  });
});

describe("The goal in words", () => {
  it.each<[Goal | null, number | null, string, string]>([
    ["lose_fat", -75, "Lose fat, fast", "I help you lose fat."], ["gain_muscle", null, "Gain muscle", "I help you build muscle."],
    ["recomp", 0, "Recomp", "I help you build muscle and lose fat."], ["maintain", 0, "Maintain", "I help you hold your weight."],
    [null, null, "Not chosen yet", "Choose a goal and I will plan your meals around it."],
  ])("%s at %s", (goal, goalRateBpWeek, summary, line) => {
    expect([goalSummary({ goal, goalRateBpWeek }), agentLine(goal, null, null)]).toEqual([summary, line]);
  });
  it("names one number when training and rest days are the same", () => {
    expect(agentLine("maintain", 2000, 2000)).toBe("I help you hold your weight. That is 2,000 kcal a day.");
  });
  it("offers a pace only for the two goals that have one", () => {
    const picker = (goal: Goal | null, rate: number | null) => html(<GoalPicker goal={goal} rate={rate} onChange={() => {}} />);
    expect([picker(null, null), picker("recomp", 0), picker("maintain", 0)].filter((m) => m.includes("How fast"))).toEqual([]);
    expect(picker("lose_fat", -25)).toContain("About 0.25% of your body weight lost each week.");
    expect(picker("gain_muscle", null)).toContain("No pace is chosen, so your calories hold your weight.");
  });
});

describe("The agent card in Settings", () => {
  it("leads to the agent with a goal, and without a goal asks for one", () => {
    expect(html(<AgentCard goal="gain_muscle" />)).toMatch(/href="\/settings\/agent"[\s\S]*Dash[\s\S]*Helps you build muscle\./);
    expect(html(<AgentCard goal={null} />)).toContain("Give it a goal.");
  });
});
