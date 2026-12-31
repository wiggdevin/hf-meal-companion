// @vitest-environment jsdom
/** Where the keyboard goes while a program is chosen and added: the pressed button goes with its step. Synthetic data only. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProgramBuilder from "@/components/training/ProgramBuilder";
import ProgramSheet from "@/components/training/ProgramSheet";
import { todayIso } from "@/lib/settings/date";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY } from "@/lib/training/program-library";
import { button, clock, h, openTrain, setUp } from "./_harness";

setUp({ ny: true });
type Saved = { id: string; rev: number; name: string; exercises: string[] };
beforeEach(() => {
  const real = globalThis.fetch; let routines: Saved[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== "/api/training/routines") return real(input, init);
    if (!init?.method || init.method === "GET") return Response.json({ routines });
    const { baseRev, ...rest } = JSON.parse(String(init.body)) as Omit<Saved, "rev"> & { baseRev: number };
    const routine = { ...rest, rev: baseRev + 1 };
    routines = [...routines.filter((r) => r.id !== routine.id), routine];
    return Response.json({ routine });
  });
});

const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); await act(async () => { fireEvent.click(b); }); };
const heading = () => document.activeElement?.tagName === "H2" ? document.activeElement.textContent : document.activeElement?.tagName;
const template = PROGRAM_LIBRARY[0];
const doc = () => buildProgramFromTemplate(template.id, { today: todayIso(), days: 3 });

describe("the program builder and sheet", () => {
  it("give the keyboard to the step's heading, also after a save and after its Undo", async () => {
    render(<ProgramBuilder variant="sheet" h={h} />);
    for (const name of ["Continue", "Continue"]) { await press(name); await waitFor(() => expect(heading()).toBe("Reading your selection")); }
    await press("Back"); await waitFor(() => expect(heading()).toBe("Reading your selection"));
    await press("Continue"); await press("Review plan"); await waitFor(() => expect(heading()).toBe("Review with Dash"));
    await press("Add to my week"); await waitFor(() => expect(heading()).toBe("Added to your week"));
    await press("Undo change"); await waitFor(() => expect(heading()).toBe("Review with Dash"));
  });
  it("the sheet gives it to its title after a save", async () => {
    render(<ProgramSheet h={h} template={template} start={doc()} onClose={() => {}} />);
    await press("Start this program"); await button("Undo change"); await waitFor(() => expect(heading()).toBe(template.name));
    await press("Undo change"); await button("Start this program"); await waitFor(() => expect(heading()).toBe(template.name));
  });
  it("leaves someone who has moved on during the save where they are", async () => {
    render(<><button type="button">Elsewhere</button><ProgramBuilder variant="page" h={h} /></>);
    for (const name of ["Continue", "Continue", "Review plan"]) await press(name);
    const add = await button("Add to my week"), elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    await act(async () => { add.focus(); fireEvent.click(add); elsewhere.focus(); });
    await button("Undo change"); expect(document.activeElement).toBe(elsewhere);
  });
});

describe("the Train page", () => {
  it("has the keyboard on the week after a program from the card was added and the sheet is closed", async () => {
    await openTrain(); await press("Days and equipment");
    const start = within(screen.getByRole("dialog", { hidden: true })).getByRole("button", { name: "Start this program" });
    start.focus(); await act(async () => { fireEvent.click(start); }); await button("Undo change");
    await press("Done"); await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.isConnected).toBe(true);
  });
  it("moves the keyboard on when the week card with it changes to finished", async () => {
    await openTrain(); await press("Days and equipment");
    const start = within(screen.getByRole("dialog", { hidden: true })).getByRole("button", { name: "Start this program" });
    start.focus(); await act(async () => { fireEvent.click(start); }); await button("Undo change"); await press("Done");
    const change = await button("Change"); change.focus();
    clock(60 * 24 * 60); await act(async () => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await screen.findByText(/is finished\. What next\?/); expect(change.isConnected).toBe(false);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
  it("leaves the keyboard on the button when the sheet is closed with nothing saved", async () => {
    await openTrain(); const change = await button("Days and equipment"); await press("Days and equipment");
    await press("Close"); await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(document.activeElement).toBe(change);
  });
});
