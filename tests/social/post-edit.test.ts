// The author of a post can change its text. The new text passes the same review, and nobody else can change it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, idParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
const ANN_PROFILE = "a1000000-0000-4000-8000-000000000001", BEN_PROFILE = "b1000000-0000-4000-8000-000000000001";
const POST = "44000000-0000-4000-8000-000000000001", CREATED = "2026-12-12T10:00:00.000Z";
const state = vi.hoisted(() => ({
  db: null as MockDb | null, user: "", texts: [] as string[],
  review: async (): Promise<Record<string, unknown>> => ({ passed: true, spectrumScore: 95, domainOk: true, visualOk: true, reasonCodes: [] }),
}));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: async ({ text }: { text: string }) => { state.texts = [...state.texts, text]; return state.review(); },
}));

import { GET, PATCH } from "@/app/api/social/posts/[id]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const url = `http://localhost/api/social/posts/${POST}`;
const edit = async (body: unknown, id = POST) => {
  const res = await PATCH(req(url, "PATCH", body), idParam(id));
  return { status: res.status, body: await res.json() as { post?: Record<string, unknown>; error?: string } };
};
const read = async () => (await (await GET(req(url), idParam(POST))).json() as { post: Record<string, unknown> }).post;
const row = () => state.db!.tables["social.posts"].find((p) => p.id === POST)!;
const PASSED = state.review;
const RECIPE = { title: "Rice pot", ingredients: [{ name: "Rice", grams: 400 }], servings: 4, steps: ["Rinse the rice"] };

beforeEach(() => {
  resetRateLimits();
  state.user = ANN; state.review = PASSED; state.texts = [];
  const db = state.db = createMockDb();
  seedAccount(db, { userId: ANN, profileId: ANN_PROFILE, handle: "ann_eats", displayName: "Ann", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_PROFILE, handle: "ben_eats", displayName: "Ben", birthDate: "1990-06-18" });
  seedPost(db, { id: POST, author_profile_id: ANN_PROFILE, kind: "photo", media_path: `${ANN_PROFILE}/rice.jpg`, mime_type: "image/jpeg",
    caption: "Rice for fuor", recipe_payload: RECIPE, created_at: CREATED, updated_at: CREATED });
});

describe("editing a post", () => {
  it("changes the text, keeps the picture and the date, and tells readers that it was edited", async () => {
    expect((await read()).edited).toBeUndefined();
    const { status, body } = await edit({
      caption: " Rice for four ", tribe: "sweet", city: null, tags: ["#Dinner"], mealCostCents: 120, recipePayload: { ...RECIPE, steps: ["Rinse the rice", "Simmer"] },
    });
    expect(status).toBe(200);
    const want = { caption: "Rice for four", tribe: "sweet", city: null, tags: ["dinner"], mealCostCents: 120, kind: "photo", createdAt: CREATED, edited: true,
      recipePayload: { ...RECIPE, steps: ["Rinse the rice", "Simmer"] } };
    expect(body.post).toMatchObject(want);
    state.user = BEN;
    expect(await read()).toMatchObject(want);
    expect(row()).toMatchObject({ media_path: `${ANN_PROFILE}/rice.jpg`, status: "published", created_at: CREATED });
  });

  it("keeps every field that is left out", async () => {
    await edit({ caption: "Rice for four" });
    expect(row()).toMatchObject({ caption: "Rice for four", tribe: "salty", city: "Austin", tags: ["prep"], meal_cost_cents: 650, recipe_payload: RECIPE });
  });

  it("reviews the whole new text, and leaves the post alone when it fails", async () => {
    const before = { ...row() };
    state.review = async () => ({ passed: false, spectrumScore: 10, domainOk: false, visualOk: true, reasonCodes: ["off_topic"] });
    const { status, body } = await edit({ caption: "Buy my coins", recipePayload: { ...RECIPE, credit: { name: "Coin shop" } } });
    expect([status, body.error]).toEqual([422, "jadas_quality_gate"]);
    for (const part of ["Buy my coins", "Rice pot", "Rinse the rice", "Coin shop"]) expect(state.texts.join("\n")).toContain(part);
    expect(row()).toEqual(before);
  });

  it("does not lift the score that the picture was given", async () => {
    await edit({ caption: "Rice for four" });
    expect(row().spectrum_score).toBe(85);
    state.review = async () => ({ ...(await PASSED()), spectrumScore: 70 });
    await edit({ caption: "Rice for five" });
    expect(row().spectrum_score).toBe(70);
  });

  it("does nothing when nothing changed", async () => {
    // The database gives the keys back in another order, and a phone can send null for an empty field.
    const same = { steps: RECIPE.steps, title: RECIPE.title, servings: 4, kcal: null, credit: null, ingredients: [{ grams: 400, name: "Rice" }] };
    const { status, body } = await edit({ caption: "Rice for fuor", recipePayload: same });
    expect([status, body.post!.edited, state.texts.length, row().updated_at]).toEqual([200, undefined, 0, CREATED]);
  });

  it("refuses the post of another member, and one that is gone, without a review", async () => {
    const before = { ...row() };
    state.user = BEN;
    expect(await edit({ caption: "Ben was here" })).toMatchObject({ status: 404, body: { error: "post_not_found" } });
    expect(row()).toEqual(before);
    state.user = ANN;
    for (const gone of ["removed", "rejected", "pending_review"]) {
      row().status = gone;
      expect(await edit({ caption: "Back again" })).toMatchObject({ status: 404, body: { error: "post_not_found" } });
    }
    expect([row().caption, state.texts.length]).toEqual(["Rice for fuor", 0]);
  });

  it("does not bring back a post that was taken down during the review", async () => {
    state.review = async () => { row().status = "rejected"; return PASSED(); };
    expect((await edit({ caption: "Rice for four" })).status).toBe(404);
    expect(row()).toMatchObject({ status: "rejected", caption: "Rice for fuor" });
  });

  it.each([{ caption: "" }, { caption: "x".repeat(801) }, { kind: "tip" }, { mediaPath: `${ANN_PROFILE}/other.jpg` }, { status: "published" },
    { recipePayload: { ...RECIPE, servings: 0 } }, { mealCostCents: -1 }])("refuses %j", async (body) => {
    expect((await edit(body)).status).toBe(400);
    expect(state.texts).toHaveLength(0);
  });
});
