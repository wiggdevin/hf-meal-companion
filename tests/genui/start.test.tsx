// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GenUi from "@/components/genui/GenUi";
import type { ChatScope } from "@/components/dock/chat-scope";
import { isProgramBuilderIntent } from "@/lib/coach/program-intent";
import { GENUI_ACTIONS, GENUI_COMPONENTS, genUiCatalog } from "@/lib/genui/catalog";
import { startSpec, type StartReadings } from "@/lib/genui/start";

afterEach(cleanup);
const today = "2026-12-09";
const week = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 3}`, label: "TFSSMTW"[i], value: i === 2 ? null : 100 + i }));
const LOGGED: StartReadings = { today, date: today, partial: false, week,
  eaten: { kcal: 1240.4, protein: 72.2, carbs: 140, fat: 41 }, targets: { kcal: 2100, protein: 150, carbs: 210, fat: 70 } };
const NEW: StartReadings = { ...LOGGED, eaten: null, targets: null, week: week.map((d) => ({ ...d, value: null })) };
const page = (name: "today" | "body" | "foods" | "settings", date?: string): ChatScope => ({ kind: "page", page: name, ...(date ? { date } : {}) });
const SCOPES: ChatScope[] = [{ kind: "global" }, page("today", today), page("body"), page("foods"), page("settings")];
const show = (scope: ChatScope, now: StartReadings, live = true) => {
  const onAction = vi.fn();
  return { onAction, ...render(<GenUi spec={startSpec(scope, now)} live={live} onAction={onAction} />) };
};
const labels = () => screen.getAllByRole("button").filter((b) => b.classList.contains("gen-tile")).map((b) => b.lastChild?.textContent);

describe("the first screen of Dash", () => {
  it("is built only from the catalog, on every page, with figures or without", () => {
    const days = [today, "2026-12-07", "2026-12-12"];
    for (const now of [LOGGED, NEW, { ...LOGGED, partial: true }]) for (const scope of SCOPES) for (const date of days) {
      const spec = startSpec(scope, { ...now, date });
      expect(genUiCatalog.validate(spec)).toMatchObject({ success: true });
      const asks = Object.values(spec.elements).map((el) => {
        expect(GENUI_COMPONENTS[el.type as keyof typeof GENUI_COMPONENTS].props.safeParse(el.props).error).toBeUndefined();
        return el.on?.press as { action: keyof typeof GENUI_ACTIONS; params: { text?: string } } | undefined;
      }).filter((press) => press !== undefined);
      expect(asks).toHaveLength(4);
      for (const { action, params } of asks) {
        expect(GENUI_ACTIONS[action].params.safeParse(params).error).toBeUndefined();
        // The words of a tile go to Dash. Only the builder tile may open the builder.
        expect(isProgramBuilderIntent(params.text ?? "")).toBe(false);
      }
    }
  });

  it("shows the day against its target on Today, and asks what to eat next", () => {
    const { onAction } = show(page("today", today), LOGGED);
    expect(screen.getByRole("heading", { name: "Eaten today" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Protein 72 \/ 150 g/ })).toBeTruthy();
    expect(labels()).toEqual(["What should I eat next?", "Make dinner lighter", "How is my day going?", "Build a training program"]);
    fireEvent.click(screen.getByRole("button", { name: /What should I eat next/ }));
    expect(onAction).toHaveBeenCalledWith({ name: "say", params: { text: "What should I eat next to finish today's targets?" } });
    fireEvent.click(screen.getByRole("button", { name: /Build a training program/ }));
    expect(onAction).toHaveBeenLastCalledWith({ name: "program", params: {} });
  });

  it("says when nothing is logged, when a total is not complete, and which day it is", () => {
    show(page("today", today), { ...LOGGED, eaten: null });
    expect(screen.getByRole("heading", { name: "Nothing logged today" })).toBeTruthy();
    expect(labels()[0]).toBe("Log what I ate"); cleanup();
    show(page("today", "2026-12-07"), { ...LOGGED, date: "2026-12-07", partial: true });
    expect(screen.getByRole("heading", { name: "Eaten on Mon, Dec 7" })).toBeTruthy();
    expect(screen.getByText(/the real total is higher/)).toBeTruthy(); cleanup();
    show(page("today", "2026-12-12"), { ...LOGGED, date: "2026-12-12", eaten: null });
    expect(screen.queryByRole("heading", { name: /logged/ })).toBeNull();
    expect(labels()).toContain("What is planned?");
  });

  it("shows protein by day on Train and the targets on the profile", () => {
    show(page("body"), LOGGED);
    expect(screen.getByRole("img", { name: "Protein: 6 of 7 days, 103 grams average" })).toBeTruthy();
    expect(labels()[0]).toBe("Build a training program"); cleanup();
    const { container } = show(page("settings"), LOGGED);
    expect(screen.getByRole("heading", { name: "Your targets today" })).toBeTruthy();
    expect(container.querySelector("dl")?.textContent).toBe("Calories2,100 kcalProtein150 gCarbs210 gFat70 g");
  });

  it("opens with a question when there is nothing to show yet, and never invents a target", () => {
    for (const scope of SCOPES) {
      const { container } = show(scope, NEW);
      expect(container.querySelector(".gen-greeting h3")?.textContent).toMatch(/\?$/);
      expect(container.querySelector(".gen-card, .chart")).toBeNull(); cleanup();
    }
  });

  it("keeps the builder and turns the questions off while Dash cannot answer", () => {
    show(page("body"), LOGGED, false);
    const off = screen.getAllByRole("button").map((b) => (b as HTMLButtonElement).disabled);
    expect(off).toEqual([false, true, true, true]);
  });
});
