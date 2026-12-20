// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ComposerChips, { extractReplyChips } from "@/components/coach/ComposerChips";
import { click, hasRole, noRole } from "@/tests/coach/_w4c1_b3_helpers";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const group = () => screen.getByRole("group", { name: "Suggested replies" });
const labels = () => {
  const buttons = screen.getAllByRole("button");
  buttons.forEach((b) => expect(b.className).toContain("min-h-11"));
  return buttons.map((b) => b.textContent);
};

it("renders 44 px starter chips on empty thread and routes Build a program vs send", () => {
  const onSend = vi.fn(() => true); const onBuildProgram = vi.fn();
  render(<ComposerChips isEmpty onSend={onSend} onBuildProgram={onBuildProgram} />);
  expect(group().getAttribute("data-composer-chips")).toBe("starter");
  expect(labels()).toEqual(["Build a program", "Plan dinner", "Shop my list", "Check protein"]);
  click("Build a program"); expect(onBuildProgram).toHaveBeenCalledOnce(); expect(onSend).not.toHaveBeenCalled();
  click("Plan dinner"); expect(onSend).toHaveBeenCalledWith("Help me plan dinner tonight.");
});

it("extracts reply chips, hides once used on accept, stays on decline, and renders nothing when empty", () => {
  const replyChips = extractReplyChips([
    { kind: "quick_replies", v: 1, id: "q-1", options: ["Show today", "Swap dinner"] },
    { kind: "next_action_chip", v: 1, id: "n-1", action: "log_meal", label: "Log next meal" },
  ]);
  render(<ComposerChips isEmpty={false} replyMessageId="msg-2" replyChips={replyChips} onSend={vi.fn(() => true)} />);
  expect(group().getAttribute("data-composer-chips")).toBe("reply");
  expect(labels()).toEqual(["Show today", "Swap dinner", "Log next meal"]);
  cleanup();

  const onSend = vi.fn(() => false);
  const two = extractReplyChips([{ kind: "quick_replies", v: 1, id: "q-2", options: ["Yes, swap it", "Keep plan"] }]);
  render(<ComposerChips isEmpty={false} replyMessageId="msg-3" replyChips={two} onSend={onSend} />);
  click("Yes, swap it"); expect(onSend).toHaveBeenCalledWith("Yes, swap it"); hasRole("group", "Suggested replies");
  onSend.mockReturnValue(true); click("Keep plan");
  expect(onSend).toHaveBeenCalledWith("Keep plan"); noRole("group", "Suggested replies");
  cleanup();
  expect(render(<ComposerChips isEmpty={false} replyMessageId="msg-4" replyChips={[]} onSend={vi.fn()} />)
    .container.innerHTML).toBe("");
});
