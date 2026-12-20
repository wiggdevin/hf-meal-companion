// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuickRepliesBlock from "@/components/coach/blocks/quick_replies";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";

afterEach(cleanup);
const block = { kind: "quick_replies" as const, v: 1 as const, id: "quick-1", options: ["Show today", "Plan tomorrow"] };

describe("quick replies block", () => {
  it("sends one exact new turn and hides every chip once one is used", () => {
    const sendText = vi.fn();
    render(<QuickRepliesBlock block={block} ctx={blockContext({ sendText })} />);
    fireEvent.click(screen.getByRole("button", { name: "Show today" }));
    expect(sendText).toHaveBeenCalledOnce();
    expect(sendText).toHaveBeenCalledWith("Show today");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps offered chips at least 44 px and omits when not the latest reply", () => {
    const cur = render(<QuickRepliesBlock block={block} ctx={blockContext()} />);
    for (const b of screen.getAllByRole("button")) expect(Number.parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(44);
    cur.unmount();
    expect(render(<QuickRepliesBlock block={block} ctx={blockContext({ isLatestAssistant: false })} />).container.innerHTML).toBe("");
  });
});
