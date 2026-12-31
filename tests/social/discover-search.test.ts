// The search of Discover on the server: it reads far past the first page. Made-up accounts only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req, seedAccount, seedPost, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222", CAT = "33333333-3333-4333-8333-333333333333";
const ANN_P = "a1000000-0000-4000-8000-000000000001", BEN_P = "b1000000-0000-4000-8000-000000000001", CAT_P = "c1000000-0000-4000-8000-000000000001";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import * as feedRoute from "@/app/api/social/feed/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

type Page = { items: { id: string; mealCostCents: number | null }[]; nextCursor: string | null };
const page = async (query: string): Promise<Page & { status: number }> => {
  const res = await feedRoute.GET(req(`http://localhost/api/social/feed?${query}`));
  return { status: res.status, ...(await res.json() as Page) };
};
const numbers = (p: Page) => p.items.map((x) => Number(x.id.slice(-12)));
async function all(query: string) {
  const out: Page["items"] = [];
  let cursor: string | null = null;
  do {
    const next: Page = await page(`${query}${cursor ? `&cursor=${cursor}` : ""}`);
    out.push(...next.items); cursor = next.nextCursor;
  } while (cursor);
  return out;
}

beforeEach(() => {
  resetRateLimits();
  state.user = BEN;
  const db = state.db = createMockDb();
  seedAccount(db, { userId: ANN, profileId: ANN_P, handle: "ann_eats", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_P, handle: "ben_eats", birthDate: "1990-06-18" });
  seedAccount(db, { userId: CAT, profileId: CAT_P, handle: "cat_eats", birthDate: "1990-06-18" });
  // 120 posts, the oldest first. Every tenth is about lentils, and the prices repeat.
  for (let n = 1; n <= 120; n += 1) {
    seedPost(db, { id: id(n), author_profile_id: ANN_P, kind: n % 40 === 0 ? "routine" : "tip", caption: n % 10 === 0 ? `Lentil pot ${n}` : `Plain ${n}`,
      tags: n === 3 ? ["high-protein"] : [], city: null, recipe_payload: null, meal_cost_cents: n % 4 === 0 ? 300 + (n % 12) * 50 : null,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() });
  }
});

describe("GET /api/social/feed with a search", () => {
  it("finds the oldest posts too, page by page, each once", async () => {
    const found = await all("q=lentil&limit=5");
    expect(found.map((p) => Number(p.id.slice(-12))).sort((a, b) => a - b)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    expect(numbers(await page("q=high%20protein"))).toEqual([3]);
    expect(numbers(await page("q=nothing-like-this"))).toEqual([]);
  });

  it("combines words, a chip and a price", async () => {
    expect(numbers(await page("q=lentil&pick=routines")).sort((a, b) => a - b)).toEqual([40, 80, 120]);
    expect(numbers(await page("pick=high_protein"))).toEqual([3]);
    // 40 costs $5, 80 costs $7 and 120 costs $3.
    expect(numbers(await page("q=lentil&pick=routines&maxCostCents=600&sort=price"))).toEqual([120, 40]);
  });

  it("goes from the lowest price up over all pages, also when every post is by one person", async () => {
    const found = await all("maxCostCents=800&sort=price&limit=7");
    const costs = found.map((p) => p.mealCostCents!);
    expect(costs).toHaveLength(30);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
    expect(new Set(found.map((p) => p.id)).size).toBe(30);
  });

  it("does not count a search as a view in the feed", async () => {
    await page("q=lentil"); await page("pick=routines"); await page("maxCostCents=800&sort=price");
    expect(state.db!.tables["social.feed_events"]).toEqual([]);
    await page("limit=5");
    expect(state.db!.tables["social.feed_events"].length).toBeGreaterThan(0);
  });

  it("reads past the newest 2,000 posts, and starts with the lowest price of all", async () => {
    state.db!.tables["social.posts"][0].meal_cost_cents = 100;
    for (let n = 1001; n <= 3050; n += 1) {
      seedPost(state.db!, { id: id(n), author_profile_id: CAT_P, kind: "tip", caption: `Newer ${n}`, tags: [], city: null, recipe_payload: null,
        meal_cost_cents: n === 1500 ? 700 : null, created_at: new Date(Date.UTC(2026, 11, 3, 0, n)).toISOString() });
    }
    const first = await page("q=lentil");
    expect([first.items.length, Boolean(first.nextCursor)]).toEqual([0, true]);
    expect(await all("q=lentil")).toHaveLength(12);
    const cheap = await all("maxCostCents=800&sort=price&limit=20");
    expect(cheap.map((p) => p.mealCostCents)).toEqual([100, ...cheap.slice(1).map((p) => p.mealCostCents!)].sort((a, b) => a! - b!));
    expect(cheap).toHaveLength(32);
  });

  it("leaves out a post that was hidden, and a person with a block", async () => {
    seedPost(state.db!, { id: id(200), author_profile_id: CAT_P, caption: "Lentil by Cat", created_at: "2026-12-02T00:00:00Z" });
    state.db!.tables["social.blocks"].push({ blocker_profile_id: CAT_P, blocked_profile_id: BEN_P });
    state.db!.tables["social.post_reactions"].push({ post_id: id(120), viewer_profile_id: BEN_P, kind: "not_interested", created_at: "2026-12-01T03:00:00Z" });
    const found = numbers(await page("q=lentil&limit=50"));
    expect(found).toHaveLength(11);
    expect(found).not.toContain(200);
    expect(found).not.toContain(120);
  });

  it("refuses a chip or an order that is not one", async () => {
    expect((await page("pick=toString")).status).toBe(400);
    expect((await page("sort=name")).status).toBe(400);
  });
});
