/** @vitest-environment jsdom */
/** Smoke coverage for /design (app/design/DesignGallery.tsx): every static fixture block mounts. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import DesignGallery from "@/app/design/DesignGallery";
import DesignPage from "@/app/design/page";

afterEach(cleanup);

describe("the /design gallery", () => {
  it("renders every primitive block without throwing", () => {
    expect(() => render(<DesignGallery />)).not.toThrow();
  });
  it("shows the Thinking indicator, inline and compact", () => {
    render(<DesignGallery />);
    expect(screen.getByText("Reading your photo…")).toBeTruthy();
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });
  it("colours the calorie figure through KcalText", () => {
    render(<DesignGallery />);
    expect(screen.getByText("537").className).toContain("kcal");
  });
  it("opens an anchored Sheet pop-up, not a bottom sheet", () => {
    render(<DesignGallery />);
    fireEvent.click(screen.getByRole("button", { name: "Open a sheet" }));
    expect(screen.getByRole("dialog", { name: "Edit meal" }).querySelector(".sheet-handle")).toBeNull();
  });
  it("renders the PlanComposer's ask box", () => {
    render(<DesignGallery />);
    expect(screen.getByRole("textbox", { name: "Ask for a meal idea" })).toBeTruthy();
  });
  it("renders the meal card swipe tray at every reveal stage", () => {
    render(<DesignGallery />);
    expect(screen.getByText("pending")).toBeTruthy();
    expect(screen.getByText("Delete armed")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Clear Lunch" }).length).toBeGreaterThan(0);
  });
  it("renders PhotoResult for a plate and a menu", () => {
    render(<DesignGallery />);
    expect(screen.getByRole("button", { name: "Check and log" })).toBeTruthy();
    const card = Array.from(screen.getByRole("list", { name: "Menu picks" }).querySelectorAll("button[aria-expanded]"))
      .find((b) => b.closest("[data-recipe-card]")?.textContent?.includes("Grilled salmon, greens"))!;
    fireEvent.click(card);
    expect(screen.getByRole("button", { name: "Log Grilled salmon, greens" })).toBeTruthy();
  });
  it("renders DocumentPlan's matched meal and left-out foods", () => {
    render(<DesignGallery />);
    expect(screen.getByText("Honey (1 tsp): Not in your foods yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use for this meal" })).toBeTruthy();
  });
  it("shows the new colour tokens by name", () => {
    render(<DesignGallery />);
    for (const label of ["orange-warm rim", "sage-wash / sage-ink", "field"]) expect(screen.getByText(label)).toBeTruthy();
  });
  it("mounts the Cards section: every CardFrame size, level and tone", () => {
    render(<DesignPage />);
    const cards = screen.getByRole("region", { name: "Cards" });
    for (const s of ["sm", "md", "lg"]) expect(cards.querySelector(`.card-${s}`)).toBeTruthy();
    for (const t of ["ivory", "recess", "olive", "ink", "ink-inset"]) expect(cards.querySelector(`.card-${t}`)).toBeTruthy();
    for (const s of ["xl", "lg", "md"]) expect(cards.querySelector(`.numeral.text-numeral-${s}`)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Card again" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Whole card is a button" }));
    expect(screen.getByText("Taps: 1")).toBeTruthy();
  });
});
