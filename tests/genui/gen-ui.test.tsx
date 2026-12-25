// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  const ask = (pick: "one" | "many") => specFromUiNode({ type: "card", children: [
    { type: "question", ask: "Which look good?", pick, options: ["Tofu", "Eggs", "Salmon"] }, { type: "link", page: "shop" }] });
  const say = (text: string) => [{ name: "say", params: { text } }];

  it("sends one choice at once, and several together in the order of the card", () => {
    const one = vi.fn(), many = vi.fn();
    const view = render(<GenUi spec={ask("one")} onAction={one} />);
    fireEvent.click(screen.getByRole("button", { name: "Eggs" }));
    expect(one.mock.calls).toEqual([say("Eggs")]);
    view.unmount();
    render(<GenUi spec={ask("many")} onAction={many} />);
    expect((screen.getByRole("button", { name: "Pick what fits" }) as HTMLButtonElement).disabled).toBe(true);
    for (const name of ["Salmon", "Eggs", "Tofu", "Eggs"]) fireEvent.click(screen.getByRole("checkbox", { name }));
    expect(many).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send 2" }));
    expect(many.mock.calls).toEqual([say("Tofu and Salmon")]);
  });

  it("keeps an answered question on the screen with what was ticked, and it can no longer be changed", () => {
    const view = render(<GenUi spec={ask("many")} onAction={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Tofu" }));
    view.rerender(<GenUi spec={ask("many")} live={false} onAction={vi.fn()} />);
    expect([screen.getByRole("group", { name: "Which look good?" }).matches(":disabled"), screen.queryByRole("button"),
      screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))]).toEqual([true, null, ["true", "false", "false"]]);
  });

  it("shows a choice as picked only when it was sent, and lets it be tapped again", async () => {
    const send = vi.fn(() => false as boolean);
    render(<GenUi spec={ask("one")} onAction={send} />);
    const eggs = screen.getByRole("button", { name: "Eggs" }), pressed = () => eggs.getAttribute("aria-pressed");
    fireEvent.click(eggs);
    await waitFor(() => expect([send.mock.calls.length, pressed()]).toEqual([1, "false"]));
    send.mockReturnValue(true);
    fireEvent.click(eggs);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(pressed()).toBe("true");
  });

  it("opens a page by its name, from the list in the app", () => {
    render(<GenUi spec={ask("one")} live={false} onAction={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Open your shopping list" }).getAttribute("href")).toBe("/shop");
  });

  it("draws nothing for a part that is not in the registry", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(<GenUi onAction={vi.fn()}
      spec={{ root: "a", elements: { a: { type: "iframe", props: { src: "https://example.test" }, children: [] } } }} />);
    expect(container.querySelector(".dash-answer")!.innerHTML).toBe("");
    warn.mockRestore();
  });
});
