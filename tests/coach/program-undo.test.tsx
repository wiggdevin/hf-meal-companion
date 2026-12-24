// @vitest-environment jsdom
// "Undo change" on the coach's program card, through the real conversation, builder and program storage.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import CoachConversation from "@/components/coach/CoachConversation";
import { clearBuilderSession } from "@/lib/coach/program-intent";
import { accountKey, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OLD_WEEK = JSON.stringify({ start: "2026-12-01", count: 2, name: "My old week" });
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }), usePathname: () => "/coach" }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {
  getSession: async () => ({ data: { session: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } }) }));

let h: AccountHandle;
beforeEach(() => {
  unbindAccount(); localStorage.clear(); clearBuilderSession(); h = bindAccount(USER_A);
  let routines: { id: string; rev: number }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/coach/threads")) return Response.json([]);
    if (url !== "/api/training/routines") return Response.json({}, { status: 404 });
    if (!init?.method || init.method === "GET") return Response.json({ routines });
    const { baseRev, ...rest } = JSON.parse(String(init.body)) as { id: string; baseRev: number };
    const routine = { ...rest, rev: baseRev + 1 };
    routines = [...routines.filter((r) => r.id !== routine.id), routine];
    return Response.json({ routine });
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const tap = (name: string | RegExp) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const week = () => ({ schedule: readAccountItem(h, SCHEDULE_KEY), program: readAccountItem(h, PROGRAM_DOC_KEY) });
/** Opens the coach, builds a two-day program and adds it to the week. */
async function addProgram() {
  writeAccountItem(h, SCHEDULE_KEY, OLD_WEEK);
  render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] } as never}>
    <CoachConversation scope={{ kind: "global" }} variant="page" renderHeader={() => null} />
  </CapabilitiesProvider>);
  await screen.findAllByRole("button", { name: "Build a program" });
  tap("Build a program"); await screen.findByText("What are you into?", {}, { timeout: 8_000 });
  tap(/Get stronger/); tap("Continue"); tap(/Some experience/); tap("Continue"); tap("Review plan"); tap("Add to my week");
  await screen.findByRole("region", { name: "Training program added" });
  expect(week().schedule).not.toBe(OLD_WEEK); expect(week().program).not.toBeNull();
}

describe("Undo change on the coach's program card", () => {
  it("brings back the week it says it brings back, and says which routines stay", async () => {
    await addProgram(); screen.getByRole("button", { name: "Undo change" }).focus(); tap("Undo change");
    expect(await screen.findByText("Schedule and program restored. The 2 new routines stay in Routines.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByText("Change undone"));
    expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  }, 20_000);

  it("leaves a week alone that the person changed in Train afterwards", async () => {
    await addProgram();
    const edited = JSON.stringify({ start: "2026-12-20", count: 4, name: "Edited in Train" });
    writeAccountItem(h, SCHEDULE_KEY, edited);
    const before = week(); screen.getByRole("button", { name: "Undo change" }).focus(); tap("Undo change");
    expect(await screen.findByText("Your training week has changed since, so Undo left it alone.")).toBeTruthy();
    expect(week()).toEqual(before); expect(document.activeElement).toBe(screen.getByText("Added to your week"));
    expect(screen.queryByText("Change undone")).toBeNull(); expect(screen.queryByRole("button", { name: "Undo change" })).toBeNull();
  }, 20_000);

  it("changes neither account when another one has signed in since", async () => {
    await addProgram(); const before = week();
    const theirs = JSON.stringify({ start: "2026-12-05", count: 3, name: "Their week" });
    unbindAccount(); const other = bindAccount(USER_B); writeAccountItem(other, SCHEDULE_KEY, theirs);
    tap("Undo change");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo change" })).toBeNull());
    expect(screen.queryByText("Change undone")).toBeNull();
    expect(localStorage.getItem(accountKey(other, SCHEDULE_KEY))).toBe(theirs); expect(week()).toEqual(before);
  }, 20_000);
});
