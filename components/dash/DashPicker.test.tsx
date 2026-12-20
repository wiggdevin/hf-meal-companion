// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { initialChatState } from "@/lib/coach/chat-state";
import DashTheme from "./DashTheme";
import CompanionFace from "./DashFace";
import CompanionPicker, { DashPicker } from "./DashPicker";
import { companions, expressions, looks, skins, states } from "./companions";
import { coachExpression } from "./coach-expression";
import { saveAppearance } from "./use-appearance";
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); });
const text = (s: string, sel?: string) => fireEvent.click(screen.getByText(s, sel ? { selector: sel } : undefined));
const label = (s: string) => fireEvent.click(screen.getByLabelText(s));
const clicks = (...xs: string[]) => xs.forEach((s) => text(s));
describe("Chat companions", () => {
  it("offers every face, look, and expression without saving previews", () => {
    const save = vi.fn(() => true);
    const { container } = render(<DashPicker initial={{ skin: "dash", look: "c" }} onSave={save} onCancel={vi.fn()} />);
    expect([skins.length, states.length]).toEqual([12, 9]);
    const next = screen.getByRole("button", { name: "Next expression" });
    for (const [key, lookLabel] of Object.entries(looks)) {
      text(lookLabel); expect(container.firstElementChild?.getAttribute("data-look")).toBe(key);
      for (const skin of skins) {
        const btn = screen.getByText(companions[skin].name, { selector: "button" }); fireEvent.click(btn);
        expect(btn.getAttribute("aria-pressed")).toBe("true");
        if (skin !== "dash") expect(existsSync(`public/dash/${skin}.webp`)).toBe(true);
        for (const state of states) {
          const face = container.querySelector(".dash-orbit .dash-face");
          expect([face?.getAttribute("data-skin"), face?.getAttribute("data-expression")]).toEqual([skin, state]);
          expect([face?.querySelector(".dash-eyes")?.getAttribute("d"), container.querySelector(".dash-state")?.textContent])
            .toEqual([expressions[state][1], expressions[state][0]]);
          fireEvent.click(next);
        }
      }
    }
    expect(save).not.toHaveBeenCalled(); text("Use Mince"); expect(save).toHaveBeenCalledWith("mince", "a");
  });
  it("saves only on confirmation, closes on sign-out, and discards canceled previews", () => {
    const owner = bindAccount("picker-owner"); markAccountReady(owner);
    const { container } = render(<DashTheme><CompanionPicker /><CompanionFace /></DashTheme>);
    const dialog = container.querySelector("dialog")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; fireEvent(dialog, new Event("close")); };
    clicks("Chat companion", "Burger"); label("Cancel");
    expect([dialog.open, readAccountItem(owner, "dash-appearance")]).toEqual([false, null]);
    text("Chat companion"); expect(screen.getByText("Use Dash")).toBeTruthy();
    clicks("Alloy", "Croissant", "Use Croissant");
    expect([dialog.open, Boolean(container.querySelector('.dash-avatar[data-look="b"] [data-skin="croissant"]'))]).toEqual([false, true]);
    expect(readAccountItem(owner, "dash-appearance")).toBe("croissant/b");
    text("Chat companion"); act(closeAccount);
    expect([dialog.open, container.querySelector(".dash-picker")]).toEqual([false, null]);
  });
  it("persists across remounts and resets on account change or invalid data", () => {
    const owner = bindAccount("dash-owner"); markAccountReady(owner);
    const first = render(<DashTheme><CompanionFace /></DashTheme>);
    act(() => { expect(saveAppearance(owner, "ghost", "b")).toBe(true); });
    expect(first.container.querySelector('[data-look="b"] [data-skin="ghost"]')).toBeTruthy();
    first.unmount(); expect(document.documentElement.dataset.look).toBe("c");
    const second = render(<DashTheme><CompanionPicker /></DashTheme>);
    expect(second.container.textContent).toContain("Ghost · Alloy");
    act(() => {
      const other = bindAccount("other-user"); writeAccountItem(other, "dash-appearance", "__proto__/bad");
      markAccountReady(other); expect(saveAppearance(owner, "orange", "a")).toBe(false);
      expect(readAccountItem(other, "dash-appearance")).toBe("__proto__/bad");
    });
    expect(second.container.textContent).toContain("Dash · Wildtype");
    act(() => { markAccountReady(bindAccount(owner.userId)); });
    expect(second.container.textContent).toContain("Ghost · Alloy");
    act(closeAccount); expect(second.container.textContent).toContain("Dash · Wildtype");
    expect([saveAppearance(owner, "pea", "c"), readAccountItem(owner, "dash-appearance")]).toEqual([false, "ghost/b"]);
  });
  it("previews up close, preserves choice on return, and alerts on save failure", () => {
    const save = vi.fn(() => true);
    const { container } = render(<DashPicker initial={{ skin: "dash", look: "c" }} onSave={save} onCancel={vi.fn()} />);
    clicks("Alloy", "Radish"); label("Preview expressions"); label("Previous expression");
    expect(container.querySelector('.dash-detail[data-look="b"] [data-skin="radish"][data-expression="error"]')).toBeTruthy();
    label("Next expression"); text("Back to companions"); expect(screen.getByText("Idle")).toBeTruthy();
    expect(save).not.toHaveBeenCalled(); text("Use Radish"); expect(save).toHaveBeenCalledWith("radish", "b"); cleanup();
    render(<DashPicker initial={{ skin: "ice", look: "c" }} onSave={() => false} onCancel={vi.fn()} />);
    text("Use Ice"); expect(screen.getByRole("alert").textContent).toContain("Couldn’t save");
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
