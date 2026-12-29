// @vitest-environment jsdom
/** A program save that stops halfway offers Undo beside its message. Synthetic account and routines only. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProgramBuilder from "@/components/training/ProgramBuilder";
import ProgramSheet from "@/components/training/ProgramSheet";
import PickProgram from "@/components/training/week/PickProgram";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY } from "@/lib/training/program-library";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
type Saved = { id: string; rev: number; name: string; exercises: string[] };
let h: AccountHandle, routines: Saved[], posts: number;
/** Holds back the routine save that Undo makes (the third) until a case lets it go. */
let held: Promise<void> | null;

beforeEach(() => {
  unbindAccount(); localStorage.clear(); h = bindAccount(USER); posts = 0; routines = []; held = null;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== "/api/training/routines") return Response.json({}, { status: 404 });
    if (!init?.method || init.method === "GET") return Response.json({ routines });
    if (++posts === 2) return Response.json({ error: "failed" }, { status: 500 });
    if (posts === 3) await held;
    const { baseRev, ...rest } = JSON.parse(String(init.body)) as Omit<Saved, "rev"> & { baseRev: number };
    const routine = { ...rest, rev: baseRev + 1 };
    routines = [...routines.filter((r) => r.id !== routine.id), routine];
    return Response.json({ routine });
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const template = PROGRAM_LIBRARY[0];
const doc = () => buildProgramFromTemplate(template.id, { today: todayIso(), days: 3 });
/** The person's own routine stands where the program's first day goes. */
const own = (id: string) => ({ id, rev: 2, name: "Mine", exercises: ["Squat"] });
/** One of them for whichever program the card or the builder chooses. */
const owned = () => PROGRAM_LIBRARY.flatMap((t) => (["new", "some", "regular"] as const).flatMap((level) => (["dumbbells", "bodyweight"] as const)
  .map((equipment) => own(buildProgramFromTemplate(t.id, { today: todayIso(), level, equipment }).days.find((d) => d.kind === "lift")!.routineId!))));
const tookBack = async () => {
  await press("Undo");
  await waitFor(() => expect(routines.map((r) => r.name)).toEqual(routines.map(() => "Mine")));
  expect(await screen.findByText(/Schedule and program restored/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
};

/** A second tap while Undo's own save is slow must not add the program that Undo is taking back. */
const tookBackSlowly = async (add: string | RegExp, again: string | RegExp) => {
  let release = () => {}; held = new Promise((done) => { release = done; });
  await press(add); await press("Undo");
  const button = screen.getByRole("button", { name: again });
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  await press(again);
  await act(async () => { release(); });
  expect(await screen.findByText(/Schedule and program restored/)).toBeTruthy();
  expect(screen.queryByText(/Added to your week|is active now/)).toBeNull();
  expect(routines.map((r) => r.name)).toEqual(routines.map(() => "Mine"));
  expect(screen.getByRole("button", { name: again }).getAttribute("aria-busy")).toBeNull();
};

describe("Undo after a save that stopped halfway", () => {
  it("is on the pick card", async () => {
    render(<PickProgram h={h} today={todayIso()} main over={null} sessionsLast28Days={0} onAdded={() => {}} onChange={() => {}} />);
    routines = owned();
    await press("Start this program"); await tookBack();
  });
  it("is in the program sheet", async () => {
    const start = doc(); routines = [own(start.days[0].routineId!)];
    render(<ProgramSheet h={h} template={template} start={start} onClose={() => {}} />);
    await press("Start this program"); await tookBack();
  });
  it("is in the builder", async () => {
    routines = owned();
    render(<ProgramBuilder variant="page" h={h} />);
    await press("Continue"); await press("Continue"); await press("Review plan"); await press("Add to my week"); await tookBack();
  });
  it("holds the pick card's button while it runs", async () => {
    render(<PickProgram h={h} today={todayIso()} main over={null} sessionsLast28Days={0} onAdded={() => {}} onChange={() => {}} />);
    routines = owned();
    await tookBackSlowly("Start this program", "Start this program");
  });
  it("holds the sheet's retry while it runs", async () => {
    const start = doc(); routines = [own(start.days[0].routineId!)];
    render(<ProgramSheet h={h} template={template} start={start} onClose={() => {}} />);
    await tookBackSlowly("Start this program", "Retry adding program");
  });
  it("holds the builder's retry while it runs, without saying it is fitting the week", async () => {
    routines = owned();
    render(<ProgramBuilder variant="page" h={h} />);
    await press("Continue"); await press("Continue"); await press("Review plan");
    let release = () => {}; held = new Promise((done) => { release = done; });
    await press("Add to my week"); await press("Undo");
    expect(screen.getByRole("button", { name: "Retry adding to my week" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Adjust answers" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("Fitting your week…")).toBeNull();
    await press("Retry adding to my week");
    await act(async () => { release(); });
    expect(await screen.findByText(/Schedule and program restored/)).toBeTruthy();
    expect(screen.queryByText("Added to your week")).toBeNull();
    expect(routines.map((r) => r.name)).toEqual(routines.map(() => "Mine"));
  });
});
