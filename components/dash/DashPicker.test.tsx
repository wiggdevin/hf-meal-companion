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

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.restoreAllMocks();
});

describe("Chat companions", () => {
  it("offers every face and every expression in all three looks without saving previews", () => {
    const save = vi.fn(() => true);
    const { container } = render(<DashPicker initial={{ skin: "dash", look: "c" }} onSave={save} onCancel={vi.fn()} />);
    expect(skins).toHaveLength(12);
    expect(states).toHaveLength(9);
    const next = screen.getByRole("button", { name: "Next expression" });
    for (const [key, label] of Object.entries(looks)) {
      fireEvent.click(screen.getByText(label));
      expect(container.firstElementChild?.getAttribute("data-look")).toBe(key);
      for (const skin of skins) {
        const button = screen.getByText(companions[skin].name, { selector: "button" });
        fireEvent.click(button);
        expect(button.getAttribute("aria-pressed")).toBe("true");
        if (skin !== "dash") expect(existsSync(`public/dash/${skin}.webp`)).toBe(true);
        for (const state of states) {
          const face = container.querySelector(".dash-orbit .dash-face");
          expect(face?.getAttribute("data-skin")).toBe(skin);
          expect(face?.getAttribute("data-expression")).toBe(state);
          expect(face?.querySelector(".dash-eyes")?.getAttribute("d")).toBe(expressions[state][1]);
          expect(container.querySelector(".dash-state")?.textContent).toBe(expressions[state][0]);
          fireEvent.click(next);
        }
      }
    }
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Use Mince"));
    expect(save).toHaveBeenCalledWith("mince", "a");
  });

  it("saves only on confirmation, closes on sign-out and discards a canceled preview", () => {
    const owner = bindAccount("picker-owner");
    markAccountReady(owner);
    const { container } = render(<DashTheme><CompanionPicker /><CompanionFace /></DashTheme>);
    // jsdom has a dialog element but leaves its modal methods unimplemented.
    const dialog = container.querySelector("dialog")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; fireEvent(dialog, new Event("close")); };
    const open = () => fireEvent.click(screen.getByText("Chat companion"));

    open();
    fireEvent.click(screen.getByText("Burger"));
    fireEvent.click(screen.getByLabelText("Cancel"));
    expect(dialog.open).toBe(false);
    expect(readAccountItem(owner, "dash-appearance")).toBeNull();

    open();
    expect(screen.getByText("Use Dash")).toBeTruthy();
    fireEvent.click(screen.getByText("Alloy"));
    fireEvent.click(screen.getByText("Croissant"));
    fireEvent.click(screen.getByText("Use Croissant"));
    expect(dialog.open).toBe(false);
    expect(container.querySelector('.dash-avatar[data-look="b"] [data-skin="croissant"]')).toBeTruthy();
    expect(readAccountItem(owner, "dash-appearance")).toBe("croissant/b");

    open();
    act(closeAccount);
    expect(dialog.open).toBe(false);
    expect(container.querySelector(".dash-picker")).toBeNull();
  });

  it("updates mounted chat, survives a remount, and resets on account change or invalid data", () => {
    const owner = bindAccount("dash-owner");
    markAccountReady(owner);
    const first = render(<DashTheme><CompanionFace /></DashTheme>);
    act(() => { expect(saveAppearance(owner, "ghost", "b")).toBe(true); });
    expect(first.container.querySelector('[data-look="b"] [data-skin="ghost"]')).toBeTruthy();
    first.unmount();
    expect(document.documentElement.dataset.look).toBe("c");
    const second = render(<DashTheme><CompanionPicker /></DashTheme>);
    expect(second.container.textContent).toContain("Ghost · Alloy");
    act(() => {
      const other = bindAccount("other-user");
      writeAccountItem(other, "dash-appearance", "__proto__/bad");
      markAccountReady(other);
      expect(saveAppearance(owner, "orange", "a")).toBe(false);
      expect(readAccountItem(other, "dash-appearance")).toBe("__proto__/bad");
    });
    expect(second.container.textContent).toContain("Dash · Wildtype");
    act(() => { markAccountReady(bindAccount(owner.userId)); });
    expect(second.container.textContent).toContain("Ghost · Alloy");
    act(closeAccount);
    expect(second.container.textContent).toContain("Dash · Wildtype");
    expect(saveAppearance(owner, "pea", "c")).toBe(false);
    expect(readAccountItem(owner, "dash-appearance")).toBe("ghost/b");
  });

  it("previews a character up close and keeps the selection on return", () => {
    const save = vi.fn(() => true);
    const { container } = render(<DashPicker initial={{ skin: "dash", look: "c" }} onSave={save} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByText("Alloy"));
    fireEvent.click(screen.getByText("Radish"));
    fireEvent.click(screen.getByLabelText("Preview expressions"));
    fireEvent.click(screen.getByLabelText("Previous expression"));
    expect(container.querySelector('.dash-detail[data-look="b"] [data-skin="radish"][data-expression="error"]')).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Next expression"));
    fireEvent.click(screen.getByText("Back to companions"));
    expect(screen.getByText("Idle")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Use Radish"));
    expect(save).toHaveBeenCalledWith("radish", "b");
  });

  it("shows a save failure instead of silently accepting a lost choice", () => {
    render(<DashPicker initial={{ skin: "ice", look: "c" }} onSave={() => false} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByText("Use Ice"));
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t save");
  });

  it("follows the real conversation, without claiming an unfinished change succeeded", () => {
    const state = initialChatState(null);
    const message = { id: "m", role: "assistant" as const, content: "Review this", seq: 1 };
    expect(coachExpression(state, [])).toBe("idle");
    expect(coachExpression({ ...state, typing: true }, [])).toBe("think");
    const answered = { ...state, messages: [message] };
    expect(coachExpression(answered, [])).toBe("idle");
    expect(coachExpression(answered, [], true)).toBe("done");
    expect(coachExpression(answered, [{ messageId: "m", status: "pending" }], true)).toBe("act");
    expect(coachExpression({ ...state, error: "Try again" }, [])).toBe("error");
    for (const [status, result] of [["failed", "error"], ["proposed", "unsure"]] as const) {
      expect(coachExpression(answered, [
        { messageId: "m", status }, { messageId: "m", status: "applied" },
      ], true)).toBe(result);
    }
    for (const [status, result] of [["proposed", "unsure"], ["pending", "act"], ["failed", "error"], ["applied", "idle"]] as const) {
      expect(coachExpression({ ...state, messages: [message] }, [{ messageId: "m", status }])).toBe(result);
    }
  });
});
