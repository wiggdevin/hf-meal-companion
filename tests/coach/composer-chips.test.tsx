// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ComposerChips, { extractReplyChips } from "@/components/coach/ComposerChips";
import type { UiBlock } from "@/lib/coach/ui-blocks";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ComposerChips", () => {
  it("renders starter chips when the thread is empty with every chip at least 44 px", () => {
    const onSend = vi.fn(() => true);
    const onBuildProgram = vi.fn();

    render(<ComposerChips isEmpty onSend={onSend} onBuildProgram={onBuildProgram} />);

    const group = screen.getByRole("group", { name: "Suggested replies" });
    expect(group.getAttribute("data-composer-chips")).toBe("starter");

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((btn) => btn.textContent)).toEqual([
      "Build a program",
      "Plan dinner",
      "Shop my list",
      "Check protein",
    ]);
    for (const button of buttons) {
      expect(button.className).toContain("min-h-11");
    }

    fireEvent.click(screen.getByRole("button", { name: "Build a program" }));
    expect(onBuildProgram).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Plan dinner" }));
    expect(onSend).toHaveBeenCalledWith("Help me plan dinner tonight.");
  });

  it("extracts latest reply quick_replies and next_action_chip blocks above the composer", () => {
    const blocks: UiBlock[] = [
      { kind: "quick_replies", v: 1, id: "q-1", options: ["Show today", "Swap dinner"] },
      { kind: "next_action_chip", v: 1, id: "n-1", action: "log_meal", label: "Log next meal" },
    ];
    const replyChips = extractReplyChips(blocks);
    const onSend = vi.fn(() => true);

    render(
      <ComposerChips
        isEmpty={false}
        replyMessageId="msg-2"
        replyChips={replyChips}
        onSend={onSend}
      />,
    );

    const group = screen.getByRole("group", { name: "Suggested replies" });
    expect(group.getAttribute("data-composer-chips")).toBe("reply");
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((btn) => btn.textContent)).toEqual([
      "Show today",
      "Swap dinner",
      "Log next meal",
    ]);
    for (const button of buttons) {
      expect(button.className).toContain("min-h-11");
    }
  });

  it("hides reply chips once one is used and stays visible when a send is declined", () => {
    const replyChips = extractReplyChips([
      { kind: "quick_replies", v: 1, id: "q-2", options: ["Yes, swap it", "Keep plan"] },
    ]);
    const onSend = vi.fn(() => false);

    render(
      <ComposerChips
        isEmpty={false}
        replyMessageId="msg-3"
        replyChips={replyChips}
        onSend={onSend}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Yes, swap it" }));
    expect(onSend).toHaveBeenCalledWith("Yes, swap it");
    expect(screen.getByRole("group", { name: "Suggested replies" })).toBeTruthy();

    onSend.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep plan" }));
    expect(onSend).toHaveBeenCalledWith("Keep plan");
    expect(screen.queryByRole("group", { name: "Suggested replies" })).toBeNull();
  });

  it("renders nothing when reply chip list is empty on an active thread", () => {
    const { container } = render(
      <ComposerChips isEmpty={false} replyMessageId="msg-4" replyChips={[]} onSend={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
  });
});
