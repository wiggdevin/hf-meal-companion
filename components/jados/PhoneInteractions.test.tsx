// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PostLike from "./PostLike";
import { dismissSheet, pullSheet, tapFeedback } from "./phone-motion";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function phone(reduce = false) {
  const feedback = vi.fn();
  vi.stubGlobal("jadasNative", { isNativeIOS: true, feedback });
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
  return feedback;
}

it("gives feedback only after a tap changes a like", () => {
  const feedback = phone();
  const toggle = vi.fn();
  const { rerender } = render(<PostLike count={3} liked={false} toggle={toggle} />);
  fireEvent.click(screen.getByRole("button"));
  expect(toggle).toHaveBeenCalledOnce();
  expect(feedback).not.toHaveBeenCalled();
  rerender(<PostLike count={4} liked toggle={toggle} />);
  expect(feedback).toHaveBeenCalledWith("light");
  rerender(<PostLike count={5} liked toggle={toggle} />);
  expect(feedback).toHaveBeenCalledOnce();
});

it("skips motion on reduced motion and web but preserves native touch feedback", () => {
  for (const native of [false, true]) {
    const feedback = phone(native);
    if (!native) vi.stubGlobal("jadasNative", { isNativeIOS: false, feedback });
    const dialog = document.createElement("dialog");
    dialog.open = true;
    const sheet = dialog.appendChild(document.createElement("div"));
    sheet.className = "sheet";
    sheet.animate = vi.fn();
    dialog.close = vi.fn();
    tapFeedback("select");
    dismissSheet(dialog);
    expect(dialog.close).toHaveBeenCalledOnce();
    expect(feedback).toHaveBeenCalledTimes(native ? 1 : 0);
    expect(sheet.animate).not.toHaveBeenCalled();
  }
});

it("keeps a dismissing sheet modal until its one exit finishes", async () => {
  phone();
  const dialog = document.createElement("dialog");
  dialog.open = true;
  dialog.close = vi.fn();
  const sheet = dialog.appendChild(document.createElement("div"));
  sheet.className = "sheet";
  sheet.animate = vi.fn().mockReturnValue({ finished: Promise.resolve(), cancel: vi.fn() });
  dismissSheet(dialog);
  dismissSheet(dialog);
  expect(dialog.close).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(sheet.animate).toHaveBeenCalledOnce();
  expect(dialog.close).toHaveBeenCalledOnce();
});

it("ignores controls and cancelled pulls, and closes on a committed downward drag", () => {
  phone(true);
  const { container } = render(<dialog open><div className="sheet">
    <div onPointerDown={pullSheet}>Title<button type="button">Close</button></div>
  </div></dialog>);
  const dialog = container.querySelector("dialog")!;
  dialog.close = vi.fn();
  const sheet = container.querySelector(".sheet")!;
  Object.defineProperty(sheet, "offsetHeight", { value: 480 });
  const title = screen.getByText("Title");
  title.setPointerCapture = vi.fn();
  const pointer = (target: Element, type: string, clientY: number) =>
    fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 3, isPrimary: true }));
  pointer(screen.getByRole("button"), "pointerdown", 0);
  expect(title.setPointerCapture).not.toHaveBeenCalled();
  for (const type of ["pointercancel", "pointerup"]) {
    pointer(title, "pointerdown", 20);
    pointer(title, "pointermove", 190);
    pointer(title, type, 190);
    expect(dialog.close).toHaveBeenCalledTimes(type === "pointercancel" ? 0 : 1);
  }
});
