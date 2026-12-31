// @vitest-environment jsdom
/** "Eggs" on a list holds "Egg" too (lib/foods/base-name.ts), so "take egg off my Avoid list" takes off the mark on "Eggs". */
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The server has no newer mark than this phone. */
const disk = vi.hoisted(() => ({ full: null as string | null }));
vi.mock("@/lib/sync/outbox", async (o) => {
  const real = await o<typeof import("@/lib/sync/outbox")>();
  return { ...real, enqueue: async (...[h, op, ...rest]: Parameters<typeof real.enqueue>) => {
    if (disk.full !== null && (op.payload as { name_norm?: string }).name_norm === disk.full) throw new Error("no room");
    return real.enqueue(h, op, ...rest);
  } };
});
vi.mock("@/lib/supabase/client", () => {
  const read = { select: () => read, eq: () => read, maybeSingle: async () => ({ data: null, error: null }) };
  return { browserClient: () => ({ from: () => read }) };
});

import CoachActionCard from "@/components/CoachActionCard";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction } from "@/lib/coach/apply-client";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { isServerUndoable } from "@/lib/coach/undo-types";
import type { AccountHandle } from "@/lib/device/account";
import { readFoodMembership, setFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods, loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import type { Store } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { act, applied, apply, freshPhone, noRecord, own, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";

let h: AccountHandle;
beforeEach(async () => { h = await freshPhone(); disk.full = null; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const EGG = "Egg, whole, raw";
const mark = (kind: string, name = EGG) => act(kind, { date: undefined, slot: undefined, name, foodRefId: "3f1b1a2c-0000-4000-8000-000000000011",
  alsoFoodRefIds: [], catalogFoodRevisionId: 7, kcalPer100g: 143, proteinPer100g: 12.6, carbsPer100g: 0.7, fatPer100g: 9.5, verdict: "allowed" });
const listed = async (name: string, status: "eats" | "avoid", note: string | null = null) => {
  await setFoodMembership(name, status, { note, account: h });
};
const list = (name: string) => readFoodMembership(h.userId, name)?.status;
const local = (name: string) => getFoods()[`own-${name}`];
const queued = async () => (await allOps(h)).filter((op) => op.entity === "food_membership")
  .map((op) => [(op.payload as { name_norm: string }).name_norm, (op.payload as { status: string | null }).status]);

describe("take a food off a list that holds it under another form of its name", () => {
  it("takes \"Eggs\" off Avoid for \"egg\", says so, and Undo puts it back with its note", async () => {
    own({ Eggs: "blocked" }, "avoid");
    const store = loadStore();
    saveStore({ ...store, foods: { ...store.foods, "own-Eggs": { ...store.foods["own-Eggs"], note: "hurt on 9/12" } } as Store["foods"] });
    await listed("Eggs", "avoid", "hurt on 9/12");
    expect(nameOnAvoid(h, EGG)).toBe(true);
    const action = mark("remove_from_avoid"), result = await apply(action, STAMP);
    expect(result).toMatchObject({ status: "applied", notices: ["\"Eggs\" is off your Avoid list now."] });
    expect([list("Eggs"), local("Eggs").status, local("Eggs").note, nameOnAvoid(h, EGG)]).toEqual([null, "neutral", "hurt on 9/12", false]);
    // Nothing is written about "Egg", which was on no list.
    expect(await queued()).toEqual([["eggs", "avoid"], ["eggs", null]]);
    const token = result.status === "applied" ? result.token! : null;
    expect(isServerUndoable("remove_from_avoid", token as unknown as Record<string, unknown>)).toBe(false);
    expect(await undoSays(action, token!)).toBe("undone");
    expect(readFoodMembership(h.userId, "Eggs")).toMatchObject({ status: "avoid", note: "hurt on 9/12" });
    expect([local("Eggs").status, list(EGG), nameOnAvoid(h, EGG)]).toEqual(["avoid", undefined, true]);
  });

  it("takes both off when both names are on Avoid, and Undo puts both back", async () => {
    await listed("Egg", "avoid"); await listed("Eggs", "avoid");
    const action = mark("remove_from_avoid"), token = await applied(action, STAMP);
    expect([list("Egg"), list("Eggs"), nameOnAvoid(h, EGG)]).toEqual([null, null, false]);
    expect(isServerUndoable("remove_from_avoid", token as unknown as Record<string, unknown>)).toBe(false);
    expect(await undoSays(action, token)).toBe("undone");
    expect([list("Egg"), list("Eggs")]).toEqual(["avoid", "avoid"]);
  });

  it("leaves a Favored mark on the food's own name as it is", async () => {
    await listed("Egg", "eats"); await listed("Eggs", "avoid");
    const action = mark("remove_from_avoid"), token = await applied(action, STAMP);
    expect([list("Egg"), list("Eggs")]).toEqual(["eats", null]);
    expect(await undoSays(action, token)).toBe("undone");
    expect([list("Egg"), list("Eggs")]).toEqual(["eats", "avoid"]);
  });

  it("does not touch another food, and says that nothing changed", async () => {
    await listed("Egg whites", "avoid"); await listed("Eggplant", "avoid"); await listed("Eggs", "eats");
    expect(await apply(mark("remove_from_avoid"), STAMP)).toMatchObject({ status: "failed", reason: `${EGG} is not on your Avoid list, so nothing changed.` });
    expect([list("Egg whites"), list("Eggplant"), list("Eggs")]).toEqual(["avoid", "avoid", "eats"]);
  });

  it("does the same for the Favored list", async () => {
    await listed("Eggs", "eats");
    const action = mark("remove_from_eats"), result = await apply(action, STAMP);
    expect(result).toMatchObject({ status: "applied", notices: ["\"Eggs\" is off your Favored list now."] });
    expect(list("Eggs")).toBeNull();
    expect(await undoSays(action, result.status === "applied" ? result.token! : null!)).toBe("undone");
    expect(list("Eggs")).toBe("eats");
  });

  it("says so when one mark did not come off, and Undo still puts the other back", async () => {
    await listed("Egg", "avoid"); await listed("Eggs", "avoid"); disk.full = "eggs";
    const action = mark("remove_from_avoid"), result = await apply(action, STAMP);
    expect(result).toMatchObject({ status: "applied", notices: ["\"Eggs\" is still on your Avoid list. Ask again to take it off."] });
    expect([list("Egg"), list("Eggs")]).toEqual([null, "avoid"]); disk.full = null;
    expect(await undoSays(action, result.status === "applied" ? result.token! : null!)).toBe("undone");
    expect([list("Egg"), list("Eggs")]).toEqual(["avoid", "avoid"]);
  });

  it("takes back a change to a food that had its new list already", async () => {
    await listed("Egg", "eats"); await listed("Eggs", "avoid");
    const action = mark("add_to_eats"), result = await applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl: noRecord, confirmed: true });
    expect([list("Egg"), list("Eggs")]).toEqual(["eats", null]);
    expect(await undoSays(action, result.status === "applied" ? result.token! : null!)).toBe("undone");
    expect([list("Egg"), list("Eggs")]).toEqual(["eats", "avoid"]);
  });

  it("leaves a newer choice alone on Undo", async () => {
    await listed("Eggs", "avoid");
    const action = mark("remove_from_avoid"), token = await applied(action, STAMP);
    await listed("Eggs", "eats");
    expect(await undoSays(action, token)).toBe("Eggs has changed since, so Undo left it alone.");
    expect(list("Eggs")).toBe("eats");
  });
});

describe("favor a food that Avoid holds under another form of its name", () => {
  const favor = (action: CoachAction, confirmed: boolean) => applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC",
    now: new Date("2026-10-12T08:00:00Z"), fetchImpl: noRecord, ...(confirmed ? { confirmed: true as const } : {}) });

  it("asks first. Confirm favors it and takes \"Eggs\" off Avoid, and Undo turns both back", async () => {
    await listed("Eggs", "avoid");
    const action = mark("add_to_eats");
    expect(await favor(action, false)).toMatchObject({ status: "failed", askConfirm: true });
    expect([list("Egg"), list("Eggs")]).toEqual([undefined, "avoid"]);
    const result = await favor(action, true);
    expect(result).toMatchObject({ status: "applied", notices: ["\"Eggs\" is off your Avoid list now."] });
    expect([list("Egg"), list("Eggs"), nameOnAvoid(h, EGG)]).toEqual(["eats", null, false]);
    expect(await undoSays(action, result.status === "applied" ? result.token! : null!)).toBe("undone");
    expect([list("Egg"), list("Eggs")]).toEqual([null, "avoid"]);
  });
});

describe("the card names the mark before Confirm", () => {
  const card = (action: CoachAction) => render(<CoachActionCard action={action} status="proposed" canUndo={false} onUndo={() => {}} />);

  it.each([
    ["remove_from_avoid", ["Eggs"], "Confirming takes \"Eggs\" off your Avoid list."],
    ["remove_from_avoid", ["Egg", "Eggs"], `Confirming takes ${EGG} and "Eggs" off your Avoid list.`],
    ["add_to_eats", ["Eggs"], "\"Eggs\" is on your Avoid list. Confirming takes it off."],
    ["add_to_eats", ["Egg"], `${EGG} is on your Avoid list. Confirming takes it off.`],
    ["add_to_eats", ["Egg", "Eggs"], `${EGG} and "Eggs" are on your Avoid list. Confirming takes them off.`],
    ["add_to_eats", [], `${EGG} could not be checked against your food rules.`],
  ] as const)("%s with %j on Avoid", async (kind, marks, says) => {
    for (const name of marks) await listed(name, "avoid");
    card(mark(kind));
    expect(screen.getByText(says)).toBeTruthy();
  });

  it("names every food that comes off", async () => {
    own({ "Peppers, hot chili": "blocked", "Peppers, sweet, red": "blocked" }, "avoid");
    card(mark("add_to_eats", "Pepper, black"));
    expect(screen.getByText("\"Peppers, hot chili\" and \"Peppers, sweet, red\" are on your Avoid list. Confirming takes them off.")).toBeTruthy();
  });

  it.each(["remove_from_avoid", "add_to_eats"])("%s asks again when a mark came in that the card did not name", async (kind) => {
    if (kind === "remove_from_avoid") await listed("Egg", "avoid");
    const action = mark(kind), onConfirm = vi.fn(), confirm = (named: readonly string[]) => applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl: noRecord, confirmed: true, named });
    const tap = () => { render(<CoachActionCard action={action} status="proposed" canUndo={false} onUndo={() => {}} onConfirm={onConfirm} />); fireEvent.click(screen.getByText("Confirm")); cleanup(); return onConfirm.mock.lastCall![0] as string[]; };
    const before = tap(); await listed("Eggs", "avoid");
    expect(await confirm(before)).toMatchObject({ status: "failed", askConfirm: true, reason: "\"Eggs\" is on your Avoid list now." }); expect(list("Eggs")).toBe("avoid");
    expect(await confirm(tap())).toMatchObject({ status: "applied" }); expect(list("Eggs")).toBeNull();
  });

  it("says nothing more when only the food's own name is on Avoid", async () => {
    await listed("Egg", "avoid");
    card(mark("remove_from_avoid"));
    expect(screen.queryByText(/Confirming takes/)).toBeNull();
    expect(screen.getByText("Your other food rules still apply.")).toBeTruthy();
  });
});
