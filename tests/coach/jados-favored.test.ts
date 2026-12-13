// @vitest-environment jsdom
/**
 * "Add salmon to Favored", the answer built by the real server turn and applied by the real
 * dispatcher, down to the queued membership write. Only the JG-015 case is given a rules stamp by
 * hand: the server sends none with a Favored mark. The food search card: shell/jados-favor-search.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, apply, freshPhone, server } from "./fixtures/jados-phone";
import { fastPathFavor, finalStepFavor, planWrite, SALMON } from "./fixtures/jados-favor-turn";
import { STAMP } from "./fixtures/rules-stamp";
import type { AccountHandle } from "@/lib/device/account";
import { parseRulesStamp } from "@/lib/foods/world/rules-stamp";
import { allOps } from "@/lib/sync/idb";

vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...await original<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: (await import("./fixtures/read-evidence")).clearEvidence,
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
/** The read of the server's revision for the food's name; `during` runs while it is on its way. */
const read = vi.hoisted(() => ({ during: null as null | (() => void) }));
vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = { select: () => chain, eq: () => chain,
    maybeSingle: async () => { read.during?.(); return { data: null, error: null }; } };
  return { browserClient: () => ({ from: () => chain }) };
});

let h: AccountHandle;
beforeEach(async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  h = await freshPhone();
  read.during = null;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const marks = async () => (await allOps(h)).filter((op) => op.entity === "food_membership")
  .map((op) => (op.payload as { name_norm: string; status: string })).map((row) => `${row.name_norm} ${row.status}`);

describe("Favored for a food the server just cleared", () => {
  it.each([["final step", finalStepFavor, 1], ["fast path", fastPathFavor, 0]] as const)(
    "the server's %s offers it, cleared, with no rules stamp", async (_name, turn, modelCalls) => {
      const { generate, result } = await turn();
      expect(generate).toHaveBeenCalledTimes(modelCalls);
      expect(result.actions).toMatchObject([{ kind: "add_to_eats", name: SALMON, verdict: "allowed" }]);
      expect(result.rules ?? null).toBeNull();
    });
  it("control: the same server does stamp a plan write", async () => {
    const { result } = await planWrite();
    expect(result.actions).toMatchObject([{ kind: "set_slot_meal" }]);
    expect(parseRulesStamp(result.rules)).not.toBeNull();
  });
  // The server stamps no Favored answer (needsStamp), and the phone refuses one without a stamp.
  it.fails("JG-014: a Favored mark from Dash's final step is saved", async () => {
    const { result } = await finalStepFavor();
    expect(await apply(result.actions[0], result.rules ?? null)).toMatchObject({ status: "applied" });
    expect(await marks()).toEqual(["salmon eats"]);
  });
  // The same gap on the fast path, which sends no rules at all.
  it.fails("JG-014: a Favored mark from the fast path is saved", async () => {
    const { result } = await fastPathFavor();
    expect(await apply(result.actions[0], result.rules ?? null)).toMatchObject({ status: "applied" });
    expect(await marks()).toEqual(["salmon eats"]);
  });
});

describe("a rule that arrives while the mark is being written", () => {
  const favor = () => act("add_to_eats", { name: SALMON, verdict: "allowed",
    foodRefId: "11111111-1111-4111-8111-111111111111" });
  // The rules are read before readServerMembershipRev and never again before the write.
  it.fails("JG-015: a food blocked while the server's revision is read is not marked Favored", async () => {
    // A stamped answer, so the rules check before the write has something to pass.
    read.during = () => { server.rulesVersion = 5; server.verdicts = { [SALMON]: "blocked" }; };
    const { applyCoachAction } = await import("@/lib/coach/apply-client");
    const { TEST_USER } = await import("@/tests/helpers/account");
    await applyCoachAction(favor(), { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true } as never);
    expect(server.rulesVersion).toBe(5);
    expect(await marks()).toEqual([]);
  });
});
