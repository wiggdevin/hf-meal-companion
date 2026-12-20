// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { btn, fill, makeLoggedFood, makeLoggedItem, stubVibrate, tap } from "@/tests/helpers/coloc/components/_helpers-a";
import NoteSheet from "./NoteSheet";

const entry = makeLoggedFood({
  id: "e1", foodId: "f1", name: "Bread", portionLabel: "1 slice", grams: 30,
  macros: { kcal: 80, protein: 3, carbs: 15, fat: 1 }, flags: ["gluten"], at: "2026-09-13T12:00:00.000Z",
  items: [makeLoggedItem({
    food_ref_id: "f1", grams: 30, unit: "slice", foodId: "f1", name: "Bread",
    portionLabel: "1 slice", macros: { kcal: 80, protein: 3, carbs: 15, fat: 1 },
  })],
});
type Props = Partial<Parameters<typeof NoteSheet>[0]>;
const sheet = (over: Props = {}) => <NoteSheet title="Bread" note="" entry={entry} onSave={() => {}} onClose={() => {}} {...over} />;
const show = (over: Props = {}) => render(sheet(over));
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;

describe("NoteSheet", () => {
  let vibrate: ReturnType<typeof stubVibrate>;
  beforeEach(() => { vibrate = stubVibrate(); });
  afterEach(cleanup);

  it("renders off-plan flag, empty placeholder, and existing note", () => {
    const empty = renderToStaticMarkup(sheet());
    expect(empty).toContain("off-plan: gluten");
    expect(empty).toContain("How it went, how you felt after, what you&#x27;d change…");
    expect(empty).not.toContain("Toast with butter");
    expect(renderToStaticMarkup(sheet({ note: "Toast with butter" }))).toContain("Toast with butter");
  });

  it("confirms save with haptic + btn-lg, keeps raw note on failure, and never traps close", async () => {
    const onSave = vi.fn(async () => {}), onClose = vi.fn();
    show({ onSave, onClose }); fill(box(), "felt fine");
    expect(btn("Save note").className).toContain("btn-lg");
    await act(async () => { tap("Save note"); });
    expect(onSave).toHaveBeenCalledExactlyOnceWith("felt fine");
    expect([vibrate.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);

    cleanup(); vibrate.mockClear(); onClose.mockClear();
    const fail = vi.fn(async () => { throw new Error("offline"); });
    show({ onSave: fail, onClose }); fill(box(), "hurt later  ");
    await act(async () => { tap("Save note"); });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Could not save your note. Please try again.");
    expect(alert.querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
    expect([box().value, onClose.mock.calls.length, vibrate.mock.calls.length]).toEqual(["hurt later  ", 0, 0]);

    cleanup(); fail.mockClear(); onClose.mockClear();
    show({ onSave: fail, onClose }); fill(box(), "hurt later");
    const close = () => screen.getAllByRole("button", { name: "Close" }).at(-1)!;
    await act(async () => { fireEvent.click(close()); }); expect(onClose).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(close()); });
    expect([onClose.mock.calls.length, fail.mock.calls.length]).toEqual([1, 1]);
  });

  it("ignores unchanged/whitespace editing, reports trimmed replacement across blurs, and confirms Remove", async () => {
    const onSave = vi.fn(async () => {}), onSaved = vi.fn(), onClose = vi.fn();
    show({ note: "same", onSave, onSaved, onClose });
    await act(async () => { fireEvent.blur(box()); });
    fill(box(), "same   ");
    await act(async () => { fireEvent.blur(box()); });
    await act(async () => { tap("Save note"); });
    expect([onSave, onSaved, vibrate, onClose].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0, 1]);

    cleanup(); const view = show({ note: "before", onSave, onSaved });
    fill(box(), "middle"); await act(async () => { fireEvent.blur(box()); });
    view.rerender(sheet({ note: "middle", onSave, onSaved })); expect(onSaved).not.toHaveBeenCalled();
    fill(box(), "  after \n"); await act(async () => { tap("Save note"); });
    expect(onSave).toHaveBeenLastCalledWith("after"); expect(onSaved).toHaveBeenCalledExactlyOnceWith("before", "after");

    cleanup(); onSaved.mockClear();
    show({ note: "same", onSave: async () => { throw new Error("offline"); }, onSaved });
    await act(async () => { tap("Save note"); }); fill(box(), "changed"); await act(async () => { tap("Save note"); });
    expect(onSaved).not.toHaveBeenCalled();

    cleanup(); const onRemove = vi.fn();
    show({ onRemove, removeLabel: "Remove from this day" });
    tap("Remove from this day"); expect(onRemove).not.toHaveBeenCalled();
    tap("Keep it"); expect(onRemove).not.toHaveBeenCalled();
    tap("Remove from this day"); tap("Remove"); expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
