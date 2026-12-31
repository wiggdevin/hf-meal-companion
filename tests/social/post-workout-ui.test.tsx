// @vitest-environment jsdom
// What someone shares of their training, and what others do with it.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import PostMediaCard from "@/components/social/PostMediaCard";
import { readUnfinished } from "@/components/social/unfinished-post";
import { accountHandle, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { workoutOfProgram, type SharedWorkout } from "@/lib/social/workout";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { readFromPost } from "@/lib/training/from-post";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { raceProgram } from "@/lib/training/race-plan";
import { makeAuthor, makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2 } from "./_ui-harness";

const nav = vi.hoisted(() => ({ went: [] as string[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => { nav.went[nav.went.length] = to; } }), useSearchParams: () => new URLSearchParams() }));
setupSocialUi(undefined, { ready: true });
beforeEach(() => { nav.went = []; });

const LEGS: SharedWorkout = { name: "Leg day", days: [{ name: "Leg day", exercises: ["Goblet squat", "Copenhagen plank"] }] };
/** A program whose owner put another exercise in. */
const doc = (today = "2026-12-14") => {
  const d = buildProgramFromTemplate("strength-foundation", { today, days: 2 });
  return { ...d, days: d.days.map((day, i) => (i === 0 ? { ...day, exercises: ["Copenhagen plank", ...day.exercises.slice(1)] } : day)) };
};
type Routines = { id: string; rev: number; name: string; exercises: string[] }[];
/** The routines of this account. `status` can make the next reads and saves fail. */
function serveRoutines(routines: Routines = [], posts: { postsPost?: (body: Record<string, unknown>) => Response } = {}) {
  const social = mockSocialFetch(posts), server = { saves: [] as { id: string; name: string; exercises: string[] }[], status: 200, routines };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("/api/training/routines")) return social(input, init);
    if (server.status !== 200) return Response.json({ error: "x" }, { status: server.status });
    if ((init?.method ?? "GET") === "GET") return Response.json({ routines: server.routines });
    const { id, name, exercises } = JSON.parse(String(init!.body)) as Routines[number];
    server.saves[server.saves.length] = { id, name, exercises };
    return Response.json({ routine: { id, name, exercises, rev: 1 } });
  }));
  return server;
}
function card(workout: SharedWorkout | undefined, over: { viewer?: string; id?: string } = {}) {
  const never = () => {};
  render(<PostMediaCard post={makePost({ id: over.id ?? "p-1", kind: "routine", caption: "Try this", recipePayload: null, workout, author: makeAuthor({ publicProfileId: "prof-9" }) })}
    active={false} viewerProfileId={over.viewer ?? "prof-1"} onLike={never} onSaveRecipe={never} onToggleFollow={never} onBlock={never} onReport={never} onWithdraw={never} />);
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("a workout under a post", () => {
  it("shows its exercises, and goes to Train with it", () => {
    serveRoutines(); card(LEGS);
    const text = screen.getByRole("region", { name: "Workout Leg day" }).textContent!;
    for (const part of ["Leg day · 2 exercises", "Goblet squat · Copenhagen plank"]) expect(text).toContain(part);
    const h = accountHandle();
    press("Open in Train");
    expect(nav.went).toEqual(["/train"]);
    // What Train does with it: tests/training-ui/from-post.test.tsx.
    expect(readFromPost(h)).toEqual(LEGS);
  });

  it("is not there for someone else who signs in on this phone", async () => {
    const server = serveRoutines(); card(LEGS);
    press("Open in Train");
    act(() => { unbindAccount(); markAccountReady(bindAccount(UI_USER_2)); });
    expect(readFromPost(accountHandle())).toBeNull();
    press("Save to my routines"); act(() => { unbindAccount(); markAccountReady(bindAccount(UI_USER_1)); });
    await screen.findByRole("button", { name: "Save to my routines" });
    expect(server.saves).toEqual([]);
  });

  it("says so and stays here when this phone keeps nothing", () => {
    serveRoutines(); card(LEGS);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    press("Open in Train"); full.mockRestore();
    expect(screen.getByText(/This phone could not keep it/)).toBeTruthy();
    expect(nav.went).toEqual([]);
  });

  it("is saved as one routine for each post", async () => {
    const server = serveRoutines(); card(LEGS);
    press("Save to my routines");
    expect(await screen.findByText("Saved to your routines. You find it in Train.")).toBeTruthy();
    press("Save to my routines");
    await waitFor(() => expect(server.saves).toHaveLength(2));
    expect(server.saves[0]).toMatchObject({ name: "Leg day", exercises: ["Goblet squat", "Copenhagen plank"] });
    expect(server.saves[1].id).toBe(server.saves[0].id);
    cleanup(); card(LEGS, { id: "p-2" }); press("Save to my routines");
    await waitFor(() => expect(server.saves).toHaveLength(3));
    expect(server.saves[2].id).not.toBe(server.saves[0].id);
  });

  it.each([[409, "You saved this before and changed it since. Your own version stays."], [503, "We could not confirm that this was saved. Try again: it is not saved twice."]])(
    "says what became of it when the server answers %i", async (status, text) => {
      serveRoutines().status = status; card(LEGS);
      press("Save to my routines");
      expect(await screen.findByText(text)).toBeTruthy();
    });

  it("has no buttons for its author, and is not there on a post without one", () => {
    serveRoutines(); card(LEGS, { viewer: "prof-9" });
    expect(screen.getByText(/Copenhagen plank/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open in Train" })).toBeNull();
    cleanup(); card(undefined);
    expect(screen.queryByRole("region", { name: /^Workout/ })).toBeNull();
  });
});

it("hands a program under a post to Train too", () => {
  serveRoutines(); card(workoutOfProgram(doc())!);
  expect(screen.getByRole("region", { name: "Workout Strength Foundation" }).textContent).toContain("Strength Foundation · 2 days a week · Dumbbells · 35 min");
  expect(screen.queryByRole("button", { name: "Save to my routines" })).toBeNull();
  press("Open in Train");
  expect([nav.went, readFromPost(accountHandle())]).toEqual([["/train"], workoutOfProgram(doc())!]);
});

describe("sharing a workout", () => {
  const ROUTINES = [{ id: "r-1", rev: 3, name: "Leg day", exercises: LEGS.days[0].exercises }];
  const posted = (bodies: Record<string, unknown>[]) => ({ postsPost: (body: Record<string, unknown>) => { bodies[bodies.length] = body; return Response.json({ post: makePost({ kind: "routine" }) }); } });
  const compose = () => render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
  const choose = async (label: string) => {
    fireEvent.click(await screen.findByRole("combobox", { name: "Workout to share (optional)" }));
    fireEvent.click(await screen.findByRole("option", { name: label }));
  };
  const write = (text: string) => fireEvent.change(screen.getByLabelText("Caption"), { target: { value: text } });

  it("offers the program and the routines, shows what the others will see, and posts names only", async () => {
    const bodies: Record<string, unknown>[] = [];
    serveRoutines(ROUTINES, posted(bodies));
    writeAccountItem(accountHandle(), PROGRAM_DOC_KEY, JSON.stringify(doc()));
    compose(); press("Routine"); write("My week");
    await choose("Leg day");
    expect(screen.getByText("Goblet squat · Copenhagen plank")).toBeTruthy();
    expect(screen.getByText("Others see these names and exercises. They never see your weights, dates or notes.")).toBeTruthy();
    await choose("Your program: Strength Foundation");
    await act(async () => { press("Publish post"); });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ kind: "routine", caption: "My week" });
    expect(bodies[0].workout).toEqual({ name: "Strength Foundation", days: doc().days.map(({ name, exercises }) => ({ name, exercises })),
      program: { templateId: "strength-foundation", equipment: "dumbbells", minutes: 35 } });
  });

  it("offers the routines and not a race plan, which fits its owner only", async () => {
    serveRoutines(ROUTINES);
    writeAccountItem(accountHandle(), PROGRAM_DOC_KEY, JSON.stringify(raceProgram({ race: "10k", date: "2027-02-21", weekly: 20_000, longest: 8000, runs: 3, lifts: 0, unit: "km" }, { start: "2026-12-14", weeks: 10 }, doc())));
    expect(readActiveProgram(accountHandle())!.race).toBeTruthy();
    compose(); press("Routine");
    fireEvent.click(await screen.findByRole("combobox", { name: "Workout to share (optional)" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["None", "Leg day"]);
  });

  it("goes with a routine post only", async () => {
    const bodies: Record<string, unknown>[] = [];
    serveRoutines(ROUTINES, posted(bodies)); compose(); press("Routine"); write("A tip");
    await choose("Leg day");
    press("Tip");
    expect(screen.queryByText("Goblet squat · Copenhagen plank")).toBeNull();
    await act(async () => { press("Publish post"); });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect("workout" in bodies[0]).toBe(false);
  });

  it("is another post for the server when another workout is chosen", async () => {
    const ids: unknown[] = [];
    serveRoutines([...ROUTINES, { ...ROUTINES[0], id: "r-2", name: "Pull day" }], { postsPost: (body) => { ids[ids.length] = body.requestId; return Response.json({ error: "social_unavailable" }, { status: 503 }); } });
    compose(); press("Routine"); write("My week");
    await choose("Leg day");
    for (const [n, name] of ["Leg day", "Leg day", "Pull day"].entries()) {
      if (n === 2) await choose(name);
      await act(async () => { press("Publish post"); });
      await waitFor(() => expect(ids).toHaveLength(n + 1));
    }
    expect([ids[1] === ids[0], ids[2] === ids[0]]).toEqual([true, false]);
  });

  it("stays with an unfinished post, also when the routine was changed since", async () => {
    const server = serveRoutines(ROUTINES); compose(); press("Routine");
    await choose("Leg day");
    expect(readUnfinished()!.workout).toEqual(LEGS);
    cleanup();
    server.routines = [{ ...ROUTINES[0], exercises: ["Lunge"] }];
    compose();
    expect((await screen.findByRole("combobox", { name: "Workout to share (optional)" })).textContent).toContain("Leg day");
    fireEvent.click(await screen.findByRole("combobox")); expect(await screen.findAllByRole("option", { name: "Leg day" })).toHaveLength(2);
    expect(screen.getByText("Goblet squat · Copenhagen plank")).toBeTruthy();
    press("Start over"); press("Routine");
    expect(screen.queryByText("Goblet squat · Copenhagen plank")).toBeNull();
  });

  it("says when the routines cannot be read, and tries again", async () => {
    const server = serveRoutines(ROUTINES); server.status = 503; compose(); press("Routine");
    await screen.findByText("Your routines could not be read");
    server.status = 200;
    press("Try again");
    await choose("Leg day");
    expect(screen.getByText("Goblet squat · Copenhagen plank")).toBeTruthy();
  });

  it("points to Train when there is nothing to share yet", async () => {
    serveRoutines(); compose(); press("Routine");
    expect(await screen.findByText("Save a routine or start a program in Train, and you can share it here for others to start.")).toBeTruthy();
  });

  it("stays as it is when the text is changed", () => {
    serveRoutines(ROUTINES);
    render(<PostComposerSheet editing={makePost({ kind: "routine", recipePayload: null, mediaUrl: null, workout: LEGS })} onClose={vi.fn()} onPublished={vi.fn()} />);
    expect(screen.getByText(/The workout stays\./)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Workout" })).toBeNull();
  });
});
