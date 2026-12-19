import { beforeEach, describe, expect, it, vi } from "vitest";
const calls: string[] = [];
vi.mock("@/lib/ai/call", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/call")>()),
  callModel: vi.fn(async (args: { target: () => { provider: string } }) => { calls.push(args.target().provider); return null; }) }));
vi.mock("@/lib/server/meal-snapshot-v3", () => ({ mealSnapshotV3: vi.fn() }));
vi.mock("@/lib/server/day-context", () => ({ foodsFor: vi.fn(async () => ({})), userFoodRefIds: vi.fn(async () => ({})) }));
vi.mock("@/lib/server/coach-ports", () => ({ suggestionTarget: vi.fn(async () => MAIN) }));
vi.mock("@/lib/server/viewed-day", () => ({ viewedDay: () => ({
  viewed: Promise.resolve({}), slotClock: async () => "12:30", timeOfDay: () => "12:30 PM" }) }));
vi.mock("@/lib/server/policy-profile", async () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: (await import("@/tests/helpers/constraint-profile")).TEST_PROFILE })) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/compose-pool-ports", () => ({ composePoolPorts: () => ({ focus: async () => undefined }) }));
vi.mock("@/lib/server/plan-on-hand", () => ({ readOnHand: vi.fn(async (_c: unknown, _u: unknown, _d: unknown,
  stated: string[]) => stated.map((name) => ({ name, source: "stated" }))) }));
import { mealSnapshotV3 } from "@/lib/server/meal-snapshot-v3";
import { foodsFor, userFoodRefIds } from "@/lib/server/day-context";
import { planIdeas } from "@/lib/server/plan-ideas";
import { PLAN_CHIPS, type PlanChip } from "@/lib/plan/chips";
import { eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { openSnapshot } from "@/tests/helpers/open-snapshot";
const [client, admin] = [{} as never, {} as never];
const req = (chip: PlanChip, extra = {}) => ({ chip, slot: "meal-2" as const, date: "2026-10-08", zone: "America/Denver",
  ...(chip === "on_hand" ? { stated: ["eggs", "bread"] } : {}), ...extra });
const CLOSED = eats(F.eggs, F.chicken, F.tofu, F.rice, F.bread, F.broccoli, F.banana, F.oliveOil);
const closedBody = () => ({ schemaVersion: 2, rankingVersion: "x", accountId: "u1", computedAt: "2026-10-08T00:00:00Z",
  inputsHash: "h", foods: {}, eligible: { eligibleRefIds: [], eligibleFoodIds: Object.keys(CLOSED),
    eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1 } });
const refMap = (p: string, ids: string[]) =>
  Object.fromEntries(ids.map((id, i) => [id, `${p}-0000-4000-8000-${String(i).padStart(12, "0")}`]));
const mockSnap = (body: unknown, foods = {}, refs?: Record<string, string>) => {
  vi.mocked(mealSnapshotV3).mockResolvedValueOnce(body as never);
  vi.mocked(foodsFor).mockResolvedValueOnce(foods);
  if (refs) vi.mocked(userFoodRefIds).mockResolvedValueOnce(refs);
};
beforeEach(() => { calls.length = 0; });
describe("plan ideas: no generative model call, any chip", () => {
  it.each(PLAN_CHIPS)("closed account, %s: cards from code, no model call", async (chip) => {
    mockSnap(closedBody(), CLOSED, refMap("00000000", Object.keys(CLOSED)));
    const a = await planIdeas(client, admin, "u1", req(chip));
    expect([a.cards.length > 0, a.chip, a.provenance, calls, a.serverMs >= 0, a.serverMs < 1_000])
      .toEqual([true, chip, { ai: false, source: "app" }, [], true, true]);
  });
  it.each(PLAN_CHIPS)("open account, %s: only Jev, keeping formula order on failure", async (chip) => {
    mockSnap(openSnapshot());
    const a = await planIdeas(client, admin, "u1", req(chip), { universeRefs: async (_u, ids) =>
      Object.fromEntries(ids.map((id, i) => [id, { foodRefId: refMap("11111111", [...ids])[id], catalogFoodRevisionId: i + 1 }])) });
    expect([calls.every((p) => p === "typesafe"), a.provenance, a.serverMs < 1_000])
      .toEqual([true, { ai: false, source: "app" }, true]);
  });
  it("hides unplaceable cards without resolver and excludes avoided on-hand foods", async () => {
    mockSnap(openSnapshot());
    for (const c of (await planIdeas(client, admin, "u1", req("choose"))).cards) {
      expect(c.items.some((i) => i.foodRefId?.startsWith("universe:"))).toBe(false);
    }
    mockSnap(closedBody(), { ...CLOSED, ...eats({ ...F.tuna, status: "avoid" }) });
    for (const c of (await planIdeas(client, admin, "u1", req("on_hand", { stated: ["tuna"] }))).cards) {
      expect(c.items.some((i) => /tuna/i.test(i.name))).toBe(false);
    }
  });
});
