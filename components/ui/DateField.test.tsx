// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import DateField from "./DateField";
import { formatFieldDate, monthCells, shiftMonth, validIsoDay } from "./DatePickerSheet";
import { attr, btn, clickBtn, qRole, role } from "@/tests/helpers/coloc/components/ui/_test-helpers";

const TODAY = "2026-10-01";
const mount = (props: Partial<Parameters<typeof DateField>[0]> = {}) =>
  render(<DateField aria-label="Scan date" value="2026-09-03" onChange={() => {}} today={TODAY} {...props} />);
const open = (name = /Scan date/) => { clickBtn(name); return role("dialog", /Scan date/); };
const heading = (d: HTMLElement) => within(d).getByRole("button", { name: /choose month and year/ }).textContent;
const dayBtn = (d: HTMLElement, name: string | RegExp) => within(d).getByRole("button", { name }) as HTMLButtonElement;
const noDialog = () => waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull());
afterEach(cleanup);

describe("date helpers and DateField", () => {
  it("validates helpers, shows friendly date, opens on chosen month, commits Done, gates min and max / Clear", async () => {
    const cells = monthCells("2026-09");
    expect([validIsoDay("2026-02-30"), validIsoDay(""), validIsoDay("2028-02-29"), formatFieldDate("2026-09-03"),
      shiftMonth("2026-01", -1), shiftMonth("2026-12", 1), cells.length, cells[0], cells[1], cells[30], cells[31]]).toEqual([
      null, null, "2028-02-29", "3 Sep 2026", "2025-12", "2027-01", 42, null, "2026-09-01", "2026-09-30", null,
    ]);
    const change = vi.fn(), v1 = mount({ onChange: change }), field = btn("Scan date, 3 Sep 2026");
    expect([field.textContent, field.value]).toEqual(["3 Sep 2026", "2026-09-03"]);
    const d0 = open();
    expect([heading(d0)?.includes("September 2026"), Boolean(within(d0).getByText("Thursday 3 September 2026"))])
      .toEqual([true, true]);
    const day = dayBtn(d0, "Saturday 12 September 2026"); fireEvent.click(day);
    expect([change.mock.calls.length, attr(day, "aria-pressed"),
      Boolean(within(d0).getByText("Saturday 12 September 2026"))]).toEqual([0, "true", true]);
    fireEvent.click(dayBtn(d0, "Done")); expect(change).toHaveBeenCalledWith("2026-09-12"); await noDialog();
    v1.rerender(<DateField aria-label="Scan date" value={null} onChange={() => {}} today={TODAY} />);
    expect(btn("Scan date, no date chosen").textContent).toBe("Choose a date"); v1.unmount();

    const v2 = mount({ value: null, min: "2026-09-15", max: TODAY }), d1 = open();
    const today = dayBtn(d1, "Thursday 1 October 2026, today");
    expect([heading(d1)?.includes("October 2026"), attr(today, "aria-current"), today.disabled,
      dayBtn(d1, "Friday 2 October 2026").disabled, dayBtn(d1, "Next month").disabled,
      dayBtn(d1, "Done").disabled]).toEqual([true, "date", false, true, true, true]);
    fireEvent.click(dayBtn(d1, "Previous month"));
    expect([heading(d1)?.includes("September 2026"), dayBtn(d1, "Monday 14 September 2026").disabled,
      dayBtn(d1, "Tuesday 15 September 2026").disabled, dayBtn(d1, "Previous month").disabled]).toEqual([true, true, false, true]);
    v2.unmount();
    const c2 = vi.fn(), v3 = mount({ onChange: c2, allowClear: true });
    fireEvent.click(dayBtn(open(), "Clear")); expect(c2).toHaveBeenCalledWith(null); v3.unmount();
    const v4 = mount(); expect(within(open()).queryByRole("button", { name: "Clear" })).toBeNull(); v4.unmount();
    mount({ value: null, allowClear: true }); expect(within(open()).queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("steps months, moves with PageUp and PageDown, closes on Escape/scrim/Close, and ignores disabled", async () => {
    const v1 = mount({ value: "2026-01-20" }), d1 = open();
    fireEvent.click(dayBtn(d1, "Previous month")); expect(heading(d1)).toContain("December 2025");
    fireEvent.click(dayBtn(d1, "Next month")); fireEvent.click(dayBtn(d1, "Next month"));
    expect(heading(d1)).toContain("February 2026"); fireEvent.click(dayBtn(d1, /choose month and year/));
    fireEvent.click(dayBtn(d1, "Previous year")); fireEvent.click(dayBtn(d1, "June 2025"));
    expect(heading(d1)).toContain("June 2025"); v1.unmount();
    const v2 = mount({ value: "2026-01-31" }), d2 = open(), start = dayBtn(d2, "Saturday 31 January 2026");
    await waitFor(() => expect(document.activeElement).toBe(start));
    fireEvent.keyDown(start, { key: "ArrowLeft" }); expect(attr(document.activeElement, "data-date")).toBe("2026-01-30");
    fireEvent.keyDown(document.activeElement as Element, { key: "PageDown" }); expect(heading(d2)).toContain("February 2026");
    await waitFor(() => expect(attr(document.activeElement, "data-date")).toBe("2026-02-28"));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" }); expect(heading(d2)).toContain("March 2026");
    await waitFor(() => expect(attr(document.activeElement, "data-date")).toBe("2026-03-07")); v2.unmount();
    const change = vi.fn(), outer = vi.fn(), onKey = (e: KeyboardEvent) => { if (e.key === "Escape") outer(); };
    document.addEventListener("keydown", onKey);
    try {
      const v3 = mount({ onChange: change });
      for (const dismiss of ["escape", "scrim", "close"] as const) {
        const dialog = open(); fireEvent.click(dayBtn(dialog, "Saturday 12 September 2026"));
        if (dismiss === "escape") fireEvent.keyDown(within(dialog).getByRole("grid"), { key: "Escape" });
        else { const [scrim, close] = within(dialog).getAllByRole("button", { name: "Close" });
          fireEvent.click(dismiss === "scrim" ? scrim : close); }
        await noDialog();
      }
      expect([change.mock.calls.length, outer.mock.calls.length]).toEqual([0, 0]); v3.unmount();
    } finally { document.removeEventListener("keydown", onKey); }
    mount({ value: null, disabled: true }); act(() => { clickBtn(/Scan date/); }); expect(qRole("dialog")).toBeNull();
  });
});
