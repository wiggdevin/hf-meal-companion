// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GenUi from "@/components/genui/GenUi";
import { specFromUiNode } from "@/lib/genui/from-ui-block";

afterEach(cleanup);
const spec = specFromUiNode({ type: "card", title: "Lunch", children: [
  { type: "note", text: "Lunch is next." },
  { type: "button_group", actions: [{ id: "a", label: "Log lunch", variant: "primary" }, { id: "b", label: "Swap it", variant: "outline" }] },
] });

describe("GenUi", () => {
  it("hands a pressed button to the app once, with the newest handler", () => {
    const first = vi.fn(), second = vi.fn();
    const view = render(<GenUi spec={spec} onAction={first} />);
    view.rerender(<GenUi spec={spec} onAction={second} />);
    fireEvent.click(screen.getByRole("button", { name: "Log lunch" }));
    expect([first.mock.calls, second.mock.calls]).toEqual([[], [[{ name: "say", params: { text: "Log lunch" } }]]]);
  });

  it("keeps an older answer readable and takes its buttons away", () => {
    const view = render(<GenUi spec={spec} onAction={vi.fn()} />);
    view.rerender(<GenUi spec={spec} live={false} onAction={vi.fn()} />);
    expect([Boolean(screen.getByText("Lunch is next.")), screen.queryByRole("button")]).toEqual([true, null]);
  });

  it("draws nothing for a part that is not in the registry", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(<GenUi onAction={vi.fn()}
      spec={{ root: "a", elements: { a: { type: "iframe", props: { src: "https://example.test" }, children: [] } } }} />);
    expect(container.querySelector(".dash-answer")!.innerHTML).toBe("");
    warn.mockRestore();
  });
});
