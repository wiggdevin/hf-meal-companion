// @vitest-environment jsdom
/** Whole screen: real server food-search card through CoachShell queues a single Favor mark. */
import "fake-indexeddb/auto";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { allOps } from "@/lib/sync/idb";
import { TEST_USER } from "@/tests/helpers/account";
import { searchCardFavor } from "../fixtures/jados-favor-turn";
import { freshPhone } from "../fixtures/jados-phone";
import { findTap, renderShell } from "./_w4c3_shell_harness";
const mocks = vi.hoisted(() => ({ postTurn: vi.fn() }));
vi.mock("@/lib/coach-client", async (o) => ({
  ...await o<typeof import("@/lib/coach-client")>(), fetchOlder: vi.fn(), getThread: vi.fn(),
  postTurn: mocks.postTurn, readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
vi.mock("@/lib/coach/suggest-policy", async (o) => ({
  ...await o<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: (await import("../fixtures/read-evidence")).clearEvidence,
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
vi.mock("@/lib/supabase/client", () => {
  const c: Record<string, unknown> = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: null, error: null }) };
  return { browserClient: () => ({ from: () => c }) };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("JG-014: one tap on Favor in the food search saves the mark", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const [h, { result }] = [await freshPhone(), await searchCardFavor()];
  expect(result.messages.at(-1)?.blocks).toMatchObject([{ kind: "food_search", intent: "eats",
    results: [{ status: "neutral", blocked: false, favor: "allowed" }] }]);
  expect(result.rules ?? null).toBeNull(); mocks.postTurn.mockResolvedValue(result);
  renderShell({ userId: TEST_USER, ask: "favor salmon", extras: { tz: "UTC" }, clickAsk: true });
  await findTap("Favor");
  await waitFor(async () => expect((await allOps(h)).map((op) => [op.entity, (op.payload as { status?: string }).status]))
    .toEqual([["food_membership", "eats"]]));
});
