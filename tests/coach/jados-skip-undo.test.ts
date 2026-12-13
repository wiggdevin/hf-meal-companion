// @vitest-environment jsdom
/**
 * On the phone: skip a meal, then Undo at once. Nothing changed in between, so the meal must
 * come back. The skip and its rules stamp are the server's own answer, never written by hand.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedRecipe, act, applied, DATE, freshPhone, held, onToday, openWorld, own, setFlags, SLOT, stockedKitchen,
  undoSays } from "./fixtures/jados-phone";
import { confirmedSkip } from "./fixtures/confirmed-skip";
import { STAMP } from "./fixtures/rules-stamp";
import { NOT_FAVORED, PORK, stored, storedRecipe } from "./fixtures/skip-undo-meals";
import type { AccountHandle } from "@/lib/device/account";
import { inverseOf } from "@/lib/coach/undo-types";
import { saveItemOverride } from "@/lib/plan-day-client";
import type { SlotOverride } from "@/lib/types";

vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...await original<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: (await import("./fixtures/read-evidence")).clearEvidence,
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));

let h: AccountHandle;
let answer: Awaited<ReturnType<typeof confirmedSkip>>;
beforeEach(async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  h = await freshPhone();
  answer = await confirmedSkip(DATE, SLOT);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** What a slot holds, without the id each write stamps on it. */
const food = (slot: SlotOverride | null | undefined) => ({ ...slot, mutationId: undefined });
/** Skips the meal as the person tapped it, then taps Undo. */
async function skipAndUndo(before: SlotOverride | null) {
  if (before) await saveItemOverride(DATE, SLOT, before);
  const token = await applied(answer.actions[0], answer.rules ?? null);
  expect(held()).toMatchObject({ cleared: true });
  expect(food((inverseOf(token) as { previous: SlotOverride | null }).previous)).toEqual(food(before));
  const says = await undoSays(answer.actions[0], token);
  return { says, holds: food(held()) };
}
/** The Undo worked, and the slot holds what it held before the skip. */
const back = (before: SlotOverride | null) => ({ says: "undone", holds: food(before) });

it("a standalone skip leaves the server with no rules stamp", () => {
  expect(answer.actions).toMatchObject([{ kind: "skip_slot", date: DATE, slot: SLOT }]);
  expect(answer.rules ?? null).toBeNull();
});

describe("no rules, no allergy, no diet flag (closed food world)", () => {
  // With no stamp on the skip the Undo cannot tell that the rules stood still, so an unknown food is refused.
  it.fails("JG-016: a typed food no catalog knows comes back", async () => {
    expect(await skipAndUndo(stored["typed food"])).toEqual(back(stored["typed food"]));
  });
  // The same: a closed food world admits Favored foods only.
  it.fails("JG-016: a food that is not Favored comes back", async () => {
    expect(await skipAndUndo(stored["not Favored"])).toEqual(back(stored["not Favored"]));
  });
  it("an accepted recipe comes back", async () => {
    const recipe = acceptedRecipe("Green bowl", "Spinach, raw", "Chickpeas, cooked");
    expect(await onToday(h, [recipe])).toEqual(["Green bowl"]);
    expect(await skipAndUndo(stored["accepted recipe"])).toEqual(back(stored["accepted recipe"]));
    expect(await onToday(h, [recipe])).toEqual(["Green bowl"]);
  });
  it("a generated meal comes back", async () => {
    stockedKitchen();
    const meal = await onToday(h);
    expect(meal.length).toBeGreaterThan(0);
    expect(await skipAndUndo(stored.generated)).toEqual(back(stored.generated));
    expect(await onToday(h)).toEqual(meal);
  });
  // The same for a `recipe:` override. No phone writer makes one today; this holds the shape.
  it.fails("JG-016: a recipe stored on the day comes back", async () => {
    expect(await skipAndUndo(storedRecipe)).toEqual(back(storedRecipe));
  });
  it("control: the same typed food comes back when the skip does carry a stamp", async () => {
    await saveItemOverride(DATE, SLOT, stored["typed food"]);
    const skip = act("skip_slot");
    expect(await undoSays(skip, await applied(skip, STAMP))).toBe("undone");
  });
  it("control: a Favored, cleared food comes back", async () => {
    own({ [NOT_FAVORED]: "allowed" });
    expect(await skipAndUndo(stored["not Favored"])).toEqual(back(stored["not Favored"]));
  });
});

describe("a no_pork flag, one test per outcome", () => {
  beforeEach(() => setFlags(["no_pork"]));
  // As without the flag: nothing changed between the skip and its Undo.
  it.fails("JG-016: a typed food comes back", async () => {
    expect(await skipAndUndo(stored["typed food"])).toEqual(back(stored["typed food"]));
  });
  it("a generated meal comes back", async () => {
    stockedKitchen();
    const meal = await onToday(h);
    expect(await skipAndUndo(stored.generated)).toEqual(back(stored.generated));
    expect(await onToday(h)).toEqual(meal);
  });
  it("pork the rule blocks stays away", async () => {
    own({ [PORK]: "blocked" });
    expect((await skipAndUndo(stored.pork)).says).toContain(PORK);
  });
});

describe("no rules, in the open food world a new account has", () => {
  beforeEach(() => openWorld());
  // As in a closed world: the open list does not name it either.
  it.fails("JG-016: a typed food no catalog knows comes back", async () => {
    expect(await skipAndUndo(stored["typed food"])).toEqual(back(stored["typed food"]));
  });
  it("a food that is not Favored comes back", async () => {
    expect(await skipAndUndo(stored["not Favored"])).toEqual(back(stored["not Favored"]));
  });
  it("a generated meal comes back", async () => {
    const meal = await onToday(h);
    expect(meal.length).toBeGreaterThan(0);
    expect(await skipAndUndo(stored.generated)).toEqual(back(stored.generated));
    expect(await onToday(h)).toEqual(meal);
  });
});
