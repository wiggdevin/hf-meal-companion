// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { initialChatState } from "@/lib/coach/chat-state";
import AgentStage, { OwnAgentStage } from "./AgentStage";
import DashTheme from "./DashTheme";
import CompanionFace from "./DashFace";
import LookPicker from "./LookPicker";
import { companions, expressions, looks, skins, states, type Look } from "./companions";
import { coachExpression } from "./coach-expression";
import { saveAppearance } from "./use-appearance";
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); });
const label = (s: string) => fireEvent.click(screen.getByLabelText(s));

describe("The agent's face and the app's colours", () => {
  it("draws every face with every expression, and has a picture for each", () => {
    expect([skins.length, states.length]).toEqual([12, 9]);
    for (const skin of skins) {
      if (skin !== "dash") expect(existsSync(`public/dash/${skin}.webp`)).toBe(true);
      for (const state of states) {
        const { container } = render(<AgentStage skin={skin} look="c" state={state} line="Hello." onChange={vi.fn()} />);
        const face = container.querySelector(".dash-orbit .dash-face");
        expect([face?.getAttribute("data-skin"), face?.getAttribute("data-expression"), face?.querySelector(".dash-eyes")?.getAttribute("d")])
          .toEqual([skin, state, expressions[state][1]]);
        expect([container.querySelector(".dash-name")?.textContent, container.querySelector(".dash-line")?.textContent])
          .toEqual([companions[skin].name, "Hello."]);
        cleanup();
      }
    }
  });
  it("steps to the next and the previous face, round the ends", () => {
    const change = vi.fn();
    render(<AgentStage skin="dash" look="c" line="" onChange={change} />);
    label("Next face"); label("Previous face");
    expect(change.mock.calls).toEqual([[{ skin: "ice" }], [{ skin: "mince" }]]);
  });
  it("offers every face and every look, marks the ones in use and sends one change at a tap", () => {
    const change = vi.fn();
    render(<LookPicker skin="ghost" look="b" onChange={change} />);
    expect(screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent)).toEqual(["Ghost", "Alloy"]);
    for (const skin of skins) fireEvent.click(screen.getByRole("button", { name: companions[skin].name }));
    for (const look of Object.keys(looks) as Look[]) fireEvent.click(screen.getByRole("button", { name: looks[look] }));
    expect(change.mock.calls.flat()).toEqual([...skins.map((skin) => ({ skin })), ...Object.keys(looks).map((look) => ({ look }))]);
  });
  it("saves at the tap, keeps it across remounts, and resets on an account change or invalid data", () => {
    const owner = bindAccount("dash-owner"); markAccountReady(owner);
    const first = render(<DashTheme><OwnAgentStage line="" /><CompanionFace /></DashTheme>);
    label("Next face"); label("Next face");
    expect(readAccountItem(owner, "dash-appearance")).toBe("ghost/c");
    act(() => { expect(saveAppearance(owner, "ghost", "b")).toBe(true); });
    expect(first.container.querySelector('.dash-avatar[data-look="b"] [data-skin="ghost"]')).toBeTruthy();
    first.unmount(); expect(document.documentElement.dataset.look).toBe("c");
    render(<DashTheme><OwnAgentStage line="" /></DashTheme>);
    const shown = () => [document.querySelector(".dash-name")?.textContent, document.querySelector<HTMLElement>(".dash-picker")?.dataset.look];
    expect(shown()).toEqual(["Ghost", "b"]);
    act(() => {
      const other = bindAccount("other-user"); writeAccountItem(other, "dash-appearance", "__proto__/bad");
      markAccountReady(other); expect(saveAppearance(owner, "orange", "a")).toBe(false);
      expect(readAccountItem(other, "dash-appearance")).toBe("__proto__/bad");
    });
    expect(shown()).toEqual(["Dash", "c"]);
    act(() => { markAccountReady(bindAccount(owner.userId)); });
    expect(shown()).toEqual(["Ghost", "b"]);
    act(closeAccount); expect(shown()).toEqual(["Dash", "c"]);
    expect([saveAppearance(owner, "pea", "c"), readAccountItem(owner, "dash-appearance")]).toEqual([false, "ghost/b"]);
  });
  it("says so when the phone cannot keep the choice, and stops saying it once a change is kept", () => {
    markAccountReady(bindAccount("full-phone"));
    render(<DashTheme><OwnAgentStage line="" /></DashTheme>);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    label("Next face"); expect(screen.getByRole("alert").textContent).toContain("Couldn’t save");
    full.mockRestore(); label("Next face"); expect(screen.queryByRole("alert")).toBeNull();
  });
  it("derives expression from real conversation state", () => {
    const state = initialChatState(null);
    const ans = { ...state, messages: [{ id: "m", role: "assistant" as const, content: "Review this", seq: 1 }] };
    const pair = (s: "failed" | "proposed") => [{ messageId: "m", status: s }, { messageId: "m", status: "applied" as const }];
    expect([
      coachExpression(state, []), coachExpression({ ...state, typing: true }, []), coachExpression({ ...state, error: "Try again" }, []),
      coachExpression(ans, []), coachExpression(ans, [], true), coachExpression(ans, [{ messageId: "m", status: "pending" }], true),
      ...(["failed", "proposed"] as const).map((s) => coachExpression(ans, pair(s), true)),
      ...(["proposed", "pending", "failed", "applied"] as const).map((s) => coachExpression(ans, [{ messageId: "m", status: s }])),
    ]).toEqual(["idle", "think", "error", "idle", "done", "act", "error", "unsure", "unsure", "act", "error", "idle"]);
  });
});
