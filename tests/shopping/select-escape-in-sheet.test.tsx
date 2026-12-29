// @vitest-environment jsdom
/** A choice menu inside a sheet: Escape closes the menu first, and the sheet only on the next press. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Sheet, { AttachedSheetHost } from "@/components/Sheet";
import GlassSelect from "@/components/ui/GlassSelect";

afterEach(cleanup);

const options = [{ value: "a", label: "Aisle" }, { value: "b", label: "Store" }];
const sheet = (onClose: () => void) => <Sheet title="Lists" onClose={onClose}>
  <GlassSelect aria-label="Group by" value="a" onChange={() => {}} options={options} />
</Sheet>;

describe("Escape in a sheet with an open choice menu", () => {
  it.each([["attached", AttachedSheetHost], ["modal", ({ children }: { children: React.ReactNode }) => <>{children}</>]] as const)(
    "closes the menu only, then the sheet (%s)", (_, Host) => {
      const onClose = vi.fn();
      render(<Host>{sheet(onClose)}</Host>);
      const select = screen.getByRole("combobox", { name: "Group by" });
      select.focus(); fireEvent.click(select);
      fireEvent.keyDown(select, { key: "Escape" });
      expect([select.getAttribute("aria-expanded"), onClose.mock.calls.length]).toEqual(["false", 0]);
      fireEvent.keyDown(select, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
});
