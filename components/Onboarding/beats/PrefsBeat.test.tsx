// @vitest-environment jsdom
/** One typed-first preference question with the shared tile grid as the alternative. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PrefsBeat from "./PrefsBeat";
import { CUISINE_TILE_LABELS, parseAllCuisinesText } from "@/lib/profile/onboarding-prefs-parse";
import { CUISINES } from "@/lib/profile/cuisines";

afterEach(cleanup);

const tiles = CUISINES.map((id) => ({ id, label: CUISINE_TILE_LABELS[id], ariaLabel: CUISINE_TILE_LABELS[id] }));
const label = (id: string) => CUISINE_TILE_LABELS[id as keyof typeof CUISINE_TILE_LABELS] ?? id;
const parse = (text: string) => { const r = parseAllCuisinesText(text); return { ids: r.cuisines, none: r.none }; };

function renderBeat(onDone = vi.fn()) {
  render(<PrefsBeat question="Which cuisines do you love?" helper="Pick up to 6." inputLabel="Cuisines"
    placeholder="e.g. Thai" tiles={tiles} labelFor={label} parse={parse} initial={null} max={6}
    unreadNote="High Frequency didn’t catch a cuisine there." onDone={onDone} />);
  return onDone;
}

describe("PrefsBeat", () => {
  it("a typed answer and the tile grid write one selection", () => {
    const onDone = renderBeat();
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "thai and mexican" } });
    screen.getByText("Got it: Thai & SE Asian · Mexican & Latin");
    fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
    // The typed reading is now tapped in the grid, and a tap takes one back.
    expect(screen.getByRole("button", { name: "Thai & SE Asian" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Thai & SE Asian" }));
    fireEvent.click(screen.getByRole("button", { name: "Italian" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenCalledWith(["latin_american", "italian"]);
  });

  it("never reads a health or allergy detail, and says what it did not catch", () => {
    const onDone = renderBeat();
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "I'm allergic to shrimp" } });
    screen.getByText(/health or allergy detail/);
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "spicy stuff" } });
    screen.getByText("High Frequency didn’t catch a cuisine there.");
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenCalledWith([]);
  });

  it("a typed \"none\" clears every earlier choice, typed or tapped (Sol r1 BLOCK)", () => {
    const onDone = vi.fn();
    render(<PrefsBeat question="Q" helper="H" inputLabel="Cuisines" placeholder="p" tiles={tiles} labelFor={label}
      parse={parse} initial={["korean", "italian"]} max={6} unreadNote="?" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenLastCalledWith([]);
  });

  it("\"None of these\" clears nothing and moves on when nothing is chosen, from the box or the grid", () => {
    const onDone = renderBeat();
    fireEvent.click(screen.getByRole("button", { name: "None of these" }));
    expect(onDone).toHaveBeenLastCalledWith([]);
    cleanup();
    const again = renderBeat();
    fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
    fireEvent.click(screen.getByRole("button", { name: "None of these" }));
    expect(again).toHaveBeenLastCalledWith([]);
  });

  it("once anything is chosen \"None of these\" is hidden; \"Clear choices\" clears without advancing", () => {
    const onDone = vi.fn();
    render(<PrefsBeat question="Q" helper="H" inputLabel="Cuisines" placeholder="p" tiles={tiles} labelFor={label}
      parse={parse} initial={["korean"]} max={6} unreadNote="?" onDone={onDone} />);
    expect(screen.queryByRole("button", { name: "None of these" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear choices" }));
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "None of these" }));
    expect(onDone).toHaveBeenCalledWith([]);
    // A typed reading counts as a choice too.
    cleanup();
    renderBeat();
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "thai" } });
    expect(screen.queryByRole("button", { name: "None of these" })).toBeNull();
  });

  it("\"Just pick from the list\" toggles back to \"Type instead\" and keeps the selection both ways", () => {
    const onDone = renderBeat();
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "thai" } });
    fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
    fireEvent.click(screen.getByRole("button", { name: "Italian" }));
    fireEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(screen.queryByTestId("tile-grid")).toBeNull();
    screen.getByLabelText("Cuisines");
    screen.getByText("Chosen: Thai & SE Asian · Italian");
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "korean" } });
    fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
    expect(screen.getByRole("button", { name: "Korean" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Italian" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Type instead" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenCalledWith(["southeast_asian", "italian", "korean"]);
  });

  it("typed cuisines past the cap: the read-back names only what was added, and says what was left out", () => {
    const onDone = vi.fn();
    render(<PrefsBeat question="Q" helper="H" inputLabel="Cuisines" placeholder="p" tiles={tiles} labelFor={label}
      parse={parse} initial={["korean", "japanese", "chinese", "italian"]} max={6} unreadNote="?" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "thai, mexican, greek" } });
    const line = screen.getByText(/^Got it:/);
    expect(line.textContent).toBe("Got it: Thai & SE Asian · Mexican & Latin");
    const note = screen.getByRole("status");
    expect(note.textContent).toMatch(/Up to 6/);
    expect(note.textContent).toMatch(/Mediterranean was left out/);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone.mock.calls[0][0]).toHaveLength(6);
    expect(onDone.mock.calls[0][0]).not.toContain("mediterranean");
  });

  it("typed cuisines past the cap with nothing picked: keeps the first six and names the rest", () => {
    const onDone = vi.fn();
    render(<PrefsBeat question="Q" helper="H" inputLabel="Cuisines" placeholder="p" tiles={tiles} labelFor={label}
      parse={parse} initial={[]} max={6} unreadNote="?" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Cuisines"),
      { target: { value: "mexican, italian, greek, indian, chinese, japanese, korean, thai" } });
    const note = screen.getByRole("status");
    expect(note.textContent).toMatch(/Up to 6/);
    expect(note.textContent).toMatch(/Korean · Thai & SE Asian were left out/);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone.mock.calls[0][0]).toHaveLength(6);
    expect(onDone.mock.calls[0][0]).not.toContain("korean");
  });

  it("a blocked health or allergy answer shows a jump button that calls onReviewSafety", () => {
    const onReviewSafety = vi.fn();
    render(<PrefsBeat question="Q" helper="H" inputLabel="Cuisines" placeholder="p" tiles={tiles} labelFor={label}
      parse={parse} initial={null} max={6} unreadNote="?" onReviewSafety={onReviewSafety} onDone={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "I'm allergic to shrimp" } });
    expect(screen.getByRole("alert").textContent).not.toMatch(/Avoids/);
    fireEvent.click(screen.getByRole("button", { name: "Review health & allergies" }));
    expect(onReviewSafety).toHaveBeenCalledTimes(1);
  });

  it("without onReviewSafety the notice has no button and never sends the person to Foods", () => {
    renderBeat();
    fireEvent.change(screen.getByLabelText("Cuisines"), { target: { value: "I'm allergic to shrimp" } });
    expect(screen.queryByRole("button", { name: /Review health/ })).toBeNull();
    expect(screen.getByRole("alert").textContent).not.toMatch(/Avoids|Foods/);
  });

  it("the question is a heading, which names the form", () => {
    renderBeat();
    const heading = screen.getByRole("heading", { level: 2, name: "Which cuisines do you love?" });
    expect(screen.getByRole("form", { name: "Which cuisines do you love?" })).toBeTruthy();
    expect(heading.tagName).toBe("H2");
  });

  it("holds the cap in the grid", () => {
    renderBeat();
    fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
    for (const id of CUISINES.slice(0, 7)) fireEvent.click(screen.getByRole("button", { name: CUISINE_TILE_LABELS[id] }));
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(6);
    screen.getByText(/Up to 6/);
  });
});
