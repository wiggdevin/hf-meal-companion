// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import { btn, expectClasses, tap } from "./_harness";

afterEach(cleanup);
describe("ConfirmSheet", () => {
  it("destructive: names the action, confirms once, and Cancel changes nothing", () => {
    const [onConfirm, onCancel] = [vi.fn(), vi.fn()];
    render(<ConfirmSheet title="Reset to your plan?" confirmLabel="Reset targets" destructive
      onConfirm={onConfirm} onCancel={onCancel}>Your own numbers are removed.</ConfirmSheet>);
    expect(screen.getByRole("dialog", { name: "Reset to your plan?" })).toBeTruthy();
    expect(screen.getByText("Your own numbers are removed.")).toBeTruthy();
    const confirm = btn("Reset targets"); expectClasses(confirm, "btn-danger");
    tap("Cancel"); expect(onCancel).toHaveBeenCalledTimes(1); expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(confirm); expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it("plain: the confirm button is the primary one", () => {
    render(<ConfirmSheet title="Start over?" confirmLabel="Start over"
      onConfirm={() => {}} onCancel={() => {}}>Your draft is cleared.</ConfirmSheet>);
    expectClasses(btn("Start over"), "btn-primary");
  });
});
