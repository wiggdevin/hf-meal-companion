// @vitest-environment jsdom
/** A step taken with the keyboard never leaves the focus nowhere. */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import KitchenSheet from "@/components/shopping/KitchenSheet";
import ShoppingList from "@/components/ShoppingList";
import type { Aisle } from "@/lib/foods/aisle";
import { btn, clickBtn, fill, lbl, mkLine, mkPantry, viewActions } from "./_s3_ui";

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

function Noting() {
  const [note, setNote] = useState<string | null>(null);
  return <ShoppingList title="Week" lines={[mkLine({ id: "milk", name: "Milk", note })]}
    actions={{ ...actions(), patchLine: async (_line, patch) => { setNote(patch.note ?? null); } }} />;
}

describe("a save that leaves its button switched off", () => {
  it("returns a keyboard user to the box, and leaves a tap alone", async () => {
    render(<Noting />);
    clickBtn("Details for Milk"); fill("Note", "oat"); btn("Save note").focus();
    await act(async () => { clickBtn("Save note"); });
    expect([btn("Save note").disabled, document.activeElement]).toEqual([true, lbl("Note")]);
    fill("Note", "soy"); btn("Save note").focus();
    await act(async () => { fireEvent.click(btn("Save note"), { detail: 1 }); });
    expect(document.activeElement).not.toBe(lbl("Note"));
  });
});

const TODAY = "2026-12-28";
function Kitchen({ names }: { names: string[] }) {
  const [pantry, setPantry] = useState(() => names.map((name) => mkPantry({ id: name, name, confirmedAt: "2026-01-01T00:00:00Z" })));
  return <KitchenSheet pantry={pantry} today={TODAY} onRemove={vi.fn()} onUpdateGrams={vi.fn()} onAdd={vi.fn()} onPhoto={vi.fn()} onClose={vi.fn()}
    onReconfirm={async (item) => { setPantry((cur) => cur.map((i) => (i.id === item.id ? { ...i, confirmedAt: `${TODAY}T00:00:00Z` } : i))); }} />;
}
const still = async (name: string) => {
  const yes = btn(`Yes, I still have ${name}`); yes.focus();
  await act(async () => { fireEvent.click(yes); });
};

describe("confirming what is still at home", () => {
  it("goes to the next question, then to the kitchen itself", async () => {
    render(<Kitchen names={["Rice", "Oats"]} />);
    await still("Rice");
    expect(document.activeElement).toBe(btn("Yes, I still have Oats"));
    await still("Oats");
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Your kitchen" }));
  });
});
