// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import TimeWheelSheet, { nearestQuarter, stepQuarter } from "./TimeWheelSheet";
import EditSlotSheet from "./EditSlotSheet";
import { quarterHours } from "@/lib/today/presentation";
import { attr, btn, pressKey, qrole, qs, role, tap, typeIn } from "@/tests/helpers/coloc/components/_helpers-b";

afterEach(cleanup);
const renderWheel = (value = "12:30") => {
  const onChange = vi.fn(), onClose = vi.fn();
  render(<TimeWheelSheet value={value} onChange={onChange} onClose={onClose} />);
  const dialog = role("dialog", "Meal time"), wheel = within(dialog).getByRole("listbox", { name: "Quarter hours" });
  const sel = () => within(wheel).getAllByRole("option").filter((o) => attr(o, "aria-selected") === "true").map((o) => o.textContent);
  const done = () => fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  return { onChange, onClose, dialog, wheel, sel, done };
};

describe("TimeWheelSheet", () => {
  it("snaps stored times to 15-minute values and renders all 96 options", () => {
    expect(["12:07", "12:08", "23:59", "7:30", "24:00", "noon"].map(nearestQuarter))
      .toEqual(["12:00", "12:15", "23:45", "07:30", null, null]);
    const { wheel, sel } = renderWheel("12:07");
    const opts = within(wheel).getAllByRole("option");
    expect([opts.length, sel()]).toEqual([96, ["12:00 pm"]]);
    expect(opts.map((o) => attr(o, "data-value"))).toEqual([...quarterHours()]);
  });

  it("wraps safely at day bounds via buttons and arrow keys", () => {
    expect([stepQuarter("23:45", 1), stepQuarter("00:00", -1), stepQuarter("12:07", 1)]).toEqual(["00:00", "23:45", "12:15"]);
    const late = renderWheel("23:45");
    fireEvent.click(within(late.dialog).getByRole("button", { name: "15 minutes later" }));
    expect(late.sel()).toEqual(["12:00 am"]);
    const earlier = within(late.dialog).getByRole("button", { name: "15 minutes earlier" });
    fireEvent.click(earlier); fireEvent.click(earlier);
    expect(late.sel()).toEqual(["11:30 pm"]);
    for (let i = 0; i < 3; i++) pressKey(late.wheel, "ArrowDown");
    expect(late.sel()).toEqual(["12:15 am"]);
    late.done(); expect(late.onChange).toHaveBeenCalledWith("00:15");
  });

  it("supports keyboard entry, finger scroll selection, opaque modal surface, and Escape", () => {
    const { dialog, sel, done, onChange } = renderWheel("12:30");
    const field = within(dialog).getByRole("textbox", { name: "Type a time" });
    const enter = (v: string) => { typeIn(field, v); pressKey(field, "Enter"); };
    enter("7:30"); expect(sel()).toEqual(["7:30 am"]);
    enter("19:05"); expect(sel()).toEqual(["7:00 pm"]);
    enter("25:00");
    expect([within(dialog).getByRole("alert").textContent?.includes("Type a time"), sel()]).toEqual([true, ["7:00 pm"]]);
    done(); expect(onChange).toHaveBeenCalledWith("19:00");
    cleanup();
    const sc = renderWheel("12:30");
    expect([attr(sc.dialog, "aria-modal"), Boolean(qs(".time-sheet-surface", sc.dialog))]).toEqual(["true", true]);
    sc.wheel.scrollTop = 44 * 30; fireEvent.scroll(sc.wheel); sc.done();
    expect(sc.onChange).toHaveBeenCalledWith("07:30");
    cleanup();
    const esc = renderWheel("12:30");
    fireEvent.click(within(esc.wheel).getByRole("option", { name: "1:15 pm" }));
    pressKey(esc.dialog, "Escape");
    expect([esc.onClose.mock.calls.length, esc.onChange.mock.calls.length]).toEqual([1, 0]);
  });
});

describe("EditSlotSheet meal time", () => {
  const renderSheet = () => {
    const onSave = vi.fn(), onClose = vi.fn();
    render(<EditSlotSheet open label="Lunch" planned={[]} override={undefined} target={undefined}
      foods={{}} time="12:30" onSave={onSave} onClose={onClose} />);
    return { onSave, onClose, field: () => role("textbox", "Meal time") as HTMLInputElement };
  };
  const pick115 = () => {
    tap("Choose meal time"); const wheel = role("dialog", "Meal time");
    fireEvent.click(within(wheel).getByRole("option", { name: "1:15 pm" })); return wheel;
  };

  it("replaces native time input with the wheel, keeps steps/blur, saves, and handles Escape", async () => {
    const { field, onSave, onClose } = renderSheet();
    expect([qs('input[type="time"]'), field().value]).toEqual([null, "12:30"]);
    tap("Later meal time"); expect(field().value).toBe("12:45");
    tap("Earlier meal time", 2); expect(field().value).toBe("12:15");
    typeIn(field(), "7:05"); fireEvent.blur(field()); expect(field().value).toBe("07:05");
    fireEvent.click(within(pick115()).getByRole("button", { name: "Done" }));
    expect([qrole("dialog", "Meal time"), field().value]).toEqual([null, "13:15"]);
    tap("Save changes");
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith([], undefined, "13:15"));
    expect(onClose).toHaveBeenCalled();
    cleanup();
    const esc = renderSheet();
    pressKey(within(pick115()).getByRole("listbox"), "Escape");
    expect([qrole("dialog", "Meal time"), esc.field().value, esc.onClose.mock.calls.length, esc.onSave.mock.calls.length,
      Boolean(btn("Save changes"))]).toEqual([null, "12:30", 0, 0, true]);
  });
});
