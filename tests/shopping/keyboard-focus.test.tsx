// @vitest-environment jsdom
/** A step taken with the keyboard never leaves the focus nowhere. */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import ShoppingList from "@/components/ShoppingList";
import type { Aisle } from "@/lib/foods/aisle";
import { btn, clickBtn, mkLine, viewActions } from "./_s3_ui";

afterEach(cleanup);
const actions = () => ({ ...viewActions(), setChecked: vi.fn(async () => {}) });

function Moving() {
  const [overrides, setOverrides] = useState<ReadonlyMap<string, Aisle>>(() => new Map());
  return <ShoppingList title="Week" lines={[mkLine({ id: "milk", name: "Milk" })]} actions={actions()} overrides={overrides}
    onMoveSection={async (line, section) => { setOverrides(new Map(section ? [[line.name.toLowerCase(), section]] : [])); }} />;
}

describe("moving an item to another section", () => {
  it("goes to the item in its new section and says where it went", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<Moving />);
    clickBtn("Details for Milk");
    const select = screen.getByRole("combobox", { name: "Section for Milk" });
    select.focus(); fireEvent.click(select);
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Frozen" })); });
    expect(screen.getByRole("region", { name: "Frozen" }).textContent).toContain("Milk");
    expect(document.activeElement).toBe(btn("Details for Milk"));
    expect(screen.getByText("Milk, moved to Frozen").getAttribute("aria-live")).toBe("polite");
  });
});
