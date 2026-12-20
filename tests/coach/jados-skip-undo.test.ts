// @vitest-environment jsdom
// Immediate skip Undo (JG-016) and Favored marks (JG-014/JG-015) sharing freshPhone and evidence mocks.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedRecipe, act, applied, apply, DATE, freshPhone, held, onToday, openWorld, own, server, setFlags, SLOT,
  stockedKitchen, undoSays } from "./fixtures/jados-phone";
import { confirmedSkip } from "./fixtures/confirmed-skip";
import { fastPathFavor, finalStepFavor, planWrite, SALMON } from "./fixtures/jados-favor-turn";
import { STAMP } from "./fixtures/rules-stamp";
import { NOT_FAVORED, PORK, stored, storedRecipe } from "./fixtures/skip-undo-meals";
import type { AccountHandle } from "@/lib/device/account";
import { inverseOf } from "@/lib/coach/undo-types";
import { parseRulesStamp } from "@/lib/foods/world/rules-stamp";
import { saveItemOverride } from "@/lib/plan-day-client";
import { allOps } from "@/lib/sync/idb";
import type { SlotOverride } from "@/lib/types";

vi.mock("@/lib/coach/suggest-policy", async (o) => ({
  ...(await o<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: (await import("./fixtures/read-evidence")).clearEvidence }));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
const read = vi.hoisted(() => ({ during: null as null | (() => void) }));
vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = { select: () => chain, eq: () => chain,
    maybeSingle: async () => { read.during?.(); return { data: null, error: null }; } };
  return { browserClient: () => ({ from: () => chain }) };
});

let h: AccountHandle;
let answer: Awaited<ReturnType<typeof confirmedSkip>>;
beforeEach(async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  h = await freshPhone(); read.during = null;
  answer = await confirmedSkip(DATE, SLOT);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const food = (slot: SlotOverride | null | undefined) => ({ ...slot, mutationId: undefined });
const back = (before: SlotOverride | null) => ({ says: "undone", holds: food(before) });
let skipN = 0;
async function skipAndUndo(before: SlotOverride | null) {
  const action = { ...answer.actions[0], actionId: `skip-${skipN += 1}` };
  if (before) await saveItemOverride(DATE, SLOT, before);
  const tok = await applied(action, answer.rules ?? null);
  expect(held()).toMatchObject({ cleared: true });
  expect(food((inverseOf(tok) as { previous: SlotOverride | null }).previous)).toEqual(food(before));
  return { says: await undoSays(action, tok), holds: food(held()) };
}
const marks = async () => (await allOps(h)).filter((op) => op.entity === "food_membership")
  .map((op) => op.payload as { name_norm: string; status: string }).map((r) => `${r.name_norm} ${r.status}`);

it("standalone skip leaves the server with no rules stamp", () => {
  expect(answer.actions).toMatchObject([{ kind: "skip_slot", date: DATE, slot: SLOT }]);
  expect(answer.rules ?? null).toBeNull();
});

describe("closed food world skip Undo (JG-016)", () => {
  it.each([
    ["typed food", stored["typed food"]], ["not Favored", stored["not Favored"]], ["stored recipe", storedRecipe],
  ])("%s comes back", async (_label, prev) => expect(await skipAndUndo(prev)).toEqual(back(prev)));
  it("accepted recipe and generated meal come back; stamped and favored controls come back", async () => {
    const rec = acceptedRecipe("Green bowl", "Spinach, raw", "Chickpeas, cooked");
    expect(await onToday(h, [rec])).toEqual(["Green bowl"]);
    expect(await skipAndUndo(stored["accepted recipe"])).toEqual(back(stored["accepted recipe"]));
    expect(await onToday(h, [rec])).toEqual(["Green bowl"]);

    h = await freshPhone(); stockedKitchen(); const meal = await onToday(h); expect(meal.length).toBeGreaterThan(0);
    expect(await skipAndUndo(stored.generated)).toEqual(back(stored.generated));
    expect(await onToday(h)).toEqual(meal);

    await freshPhone(); await saveItemOverride(DATE, SLOT, stored["typed food"]);
    const skip = act("skip_slot"); expect(await undoSays(skip, await applied(skip, STAMP))).toBe("undone");
    own({ [NOT_FAVORED]: "allowed" }); expect(await skipAndUndo(stored["not Favored"])).toEqual(back(stored["not Favored"]));
  });
});

describe("no_pork and open world skip Undo (JG-016)", () => {
  it.each([
    ["typed food", stored["typed food"], false], ["generated", stored.generated, true],
  ])("no_pork: %s comes back", async (_label, prev, stock) => {
    setFlags(["no_pork"]); await Promise.resolve();
    if (stock) stockedKitchen();
    const meal = stock ? await onToday(h) : null;
    expect(await skipAndUndo(prev)).toEqual(back(prev));
    if (meal) expect(await onToday(h)).toEqual(meal);
  });
  it("no_pork: blocks pork", async () => {
    setFlags(["no_pork"]); own({ [PORK]: "blocked" });
    expect((await skipAndUndo(stored.pork)).says).toContain(PORK);
  });
  it.each([
    ["typed food", stored["typed food"]], ["not Favored", stored["not Favored"]], ["generated", stored.generated],
  ])("open world: %s comes back", async (_label, prev) => {
    openWorld(); const meal = prev === stored.generated ? await onToday(h) : null;
    if (meal) expect(meal.length).toBeGreaterThan(0);
    expect(await skipAndUndo(prev)).toEqual(back(prev));
    if (meal) expect(await onToday(h)).toEqual(meal);
  });
});

describe("Favored marks (JG-014, JG-015)", () => {
  it.each([["final step", finalStepFavor, 1], ["fast path", fastPathFavor, 0]] as const)(
    "server %s offers cleared Favored with no stamp, and saves it (JG-014)", async (_n, turn, calls) => {
      const { generate, result } = await turn();
      expect(generate).toHaveBeenCalledTimes(calls);
      expect(result.actions).toMatchObject([{ kind: "add_to_eats", name: SALMON, verdict: "allowed" }]);
      expect(result.rules ?? null).toBeNull();
      expect(await apply(result.actions[0], result.rules ?? null)).toMatchObject({ status: "applied" });
      expect(await marks()).toEqual(["salmon eats"]);
    });
  it("stamps plan writes (control) and blocks JG-015 race during rev read", async () => {
    const { result } = await planWrite();
    expect(result.actions).toMatchObject([{ kind: "set_slot_meal" }]);
    expect(parseRulesStamp(result.rules)).not.toBeNull();

    read.during = () => { server.rulesVersion = 5; server.verdicts = { [SALMON]: "blocked" }; };
    const { applyCoachAction } = await import("@/lib/coach/apply-client");
    const { TEST_USER } = await import("@/tests/helpers/account");
    await applyCoachAction(act("add_to_eats", { name: SALMON, verdict: "allowed",
      foodRefId: "11111111-1111-4111-8111-111111111111" }), { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true } as never);
    expect(server.rulesVersion).toBe(5);
    expect(await marks()).toEqual([]);
  });
});
