// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PrefsBeat from "./PrefsBeat";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { CUISINE_TILE_LABELS, parseAllCuisinesText } from "@/lib/profile/onboarding-prefs-parse";
import { CUISINES } from "@/lib/profile/cuisines";
import { btn, fill, pressed, qBtn, qTid, tap } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(cleanup);
const tiles = CUISINES.map((id) => ({ id, label: CUISINE_TILE_LABELS[id], ariaLabel: CUISINE_TILE_LABELS[id] }));
const label = (id: string) => CUISINE_TILE_LABELS[id as keyof typeof CUISINE_TILE_LABELS] ?? id;
const parse = (text: string) => { const r = parseAllCuisinesText(text); return { ids: r.cuisines, none: r.none }; };
const renderBeat = (opts: { initial?: string[] | null; onDone?: ReturnType<typeof vi.fn<(ids: string[]) => void>>; onReviewSafety?: () => void } = {}) => {
  const onDone = opts.onDone ?? vi.fn<(ids: string[]) => void>();
  render(<PrefsBeat question="Which cuisines do you love?" helper="Pick up to 6." inputLabel="Cuisines"
    placeholder="e.g. Thai" tiles={tiles} labelFor={label} parse={parse} initial={opts.initial ?? null} max={6}
    unreadNote="JADOS didn’t catch a cuisine there." onReviewSafety={opts.onReviewSafety} onDone={onDone} />);
  return onDone;
};

describe("PrefsBeat", () => {
  it("writes one selection across typing, grid, and toggling back to typing", () => {
    const onDone = renderBeat();
    expect(screen.getByRole("heading", { level: 2, name: "Which cuisines do you love?" }).tagName).toBe("H2");
    screen.getByRole("form", { name: "Which cuisines do you love?" });
    fill("Cuisines", "thai and mexican"); screen.getByText("Got it: Thai & SE Asian · Mexican & Latin");
    tap("Just pick from the list"); expect(pressed("Thai & SE Asian")).toBe("true");
    tap("Thai & SE Asian"); tap("Italian"); tap("Next"); expect(onDone).toHaveBeenCalledWith(["latin_american", "italian"]); cleanup();
    const d2 = renderBeat(); fill("Cuisines", "thai"); tap("Just pick from the list"); tap("Italian"); tap("Type instead");
    expect(qTid("tile-grid")).toBeNull(); screen.getByLabelText("Cuisines"); screen.getByText("Chosen: Thai & SE Asian · Italian");
    fill("Cuisines", "korean"); tap("Just pick from the list"); expect([pressed("Korean"), pressed("Italian")]).toEqual(["true", "true"]);
    tap("Type instead"); tap("Next"); expect(d2).toHaveBeenCalledWith(["southeast_asian", "italian", "korean"]);
  });

  it("blocks health text (jump only when supplied), flags unread input, and handles none/clear", () => {
    const onReviewSafety = vi.fn(); const onDone = renderBeat({ onReviewSafety });
    fill("Cuisines", "I'm allergic to shrimp"); screen.getByText(/health or allergy detail/);
    expect(btn("Next").disabled).toBe(true); expect(screen.getByRole("alert").textContent).not.toMatch(/Avoids/);
    tap("Review health & allergies"); expect(onReviewSafety).toHaveBeenCalledTimes(1);
    fill("Cuisines", "spicy stuff"); screen.getByText("JADOS didn’t catch a cuisine there.");
    fill("Cuisines", ""); tap("Next"); expect(onDone).toHaveBeenCalledWith([]); cleanup();
    renderBeat(); fill("Cuisines", "I'm allergic to shrimp");
    expect(qBtn(/Review health/)).toBeNull(); expect(screen.getByRole("alert").textContent).not.toMatch(/Avoids|Foods/); cleanup();
    const d1 = renderBeat({ initial: ["korean", "italian"] }); fill("Cuisines", "none"); tap("Next");
    expect(d1).toHaveBeenLastCalledWith([]); cleanup();
    const d2 = renderBeat(); tap("None of these"); expect(d2).toHaveBeenLastCalledWith([]); cleanup();
    const d3 = renderBeat(); tap("Just pick from the list"); tap("None of these"); expect(d3).toHaveBeenLastCalledWith([]); cleanup();
    const d4 = renderBeat({ initial: ["korean"] }); expect(qBtn("None of these")).toBeNull();
    tap("Clear choices"); expect(d4).not.toHaveBeenCalled(); tap("None of these"); expect(d4).toHaveBeenCalledWith([]); cleanup();
    renderBeat(); fill("Cuisines", "thai"); expect(qBtn("None of these")).toBeNull();
  });

  it("shows the emergency words, not the health note, for a report of too much medicine", () => {
    renderBeat({ onReviewSafety: vi.fn() }); fill("Cuisines", "I took too much insulin");
    expect(screen.getByRole("alert").textContent).toBe(MEDICINE_EMERGENCY_REPLY);
    expect([btn("Next").disabled, qBtn(/Review health/)]).toEqual([true, null]);
  });

  it.each([
    [["korean", "japanese", "chinese", "italian"], "thai, mexican, greek",
      "Got it: Thai & SE Asian · Mexican & Latin", /Mediterranean was left out/, "mediterranean"],
    [[], "mexican, italian, greek, indian, chinese, japanese, korean, thai",
      null, /Korean · Thai & SE Asian were left out/, "korean"],
  ])("enforces cap of 6 on typed input (%#)", (initial, text, gotIt, omitted, excluded) => {
    const onDone = renderBeat({ initial }); fill("Cuisines", text);
    if (gotIt) expect(screen.getByText(/^Got it:/).textContent).toBe(gotIt);
    expect(screen.getByRole("status").textContent).toMatch(/Up to 6/);
    expect(screen.getByRole("status").textContent).toMatch(omitted);
    tap("Next"); expect(onDone.mock.calls[0][0]).toHaveLength(6); expect(onDone.mock.calls[0][0]).not.toContain(excluded);
  });

  it("holds the cap of 6 in the tile grid", () => {
    renderBeat(); tap("Just pick from the list");
    for (const id of CUISINES.slice(0, 7)) tap(CUISINE_TILE_LABELS[id]);
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(6); screen.getByText(/Up to 6/);
  });
});
