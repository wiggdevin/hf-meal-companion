import { beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateProfiles } from "@/lib/server/social-store";
import { JADAS_QUALITY_GATE_MESSAGE } from "@/lib/social/types";
import { syntheticJpeg } from "../helpers/synthetic-images";
import { EXTRA, extraFragments, extraJpeg, extraMp4, extraPng, extraWebm, extraWebp } from "../helpers/synthetic-media";
import { createMockDb, handleParam, idParam, req, seedAccount, seedDmPrefs, seedPost, type MockDb } from "./_harness";

const USER_1 = "10000000-0000-4000-8000-000000000001";
const USER_2 = "20000000-0000-4000-8000-000000000002";
const BASE_URL = "http://localhost/api/social";
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
/** A small photo of its own for each number. */
const photoFile = (n = 0) => { const bytes = syntheticJpeg(); bytes[bytes.length - 3] = n; return base64(bytes); };
const DEFAULT_FACTS = [
  { refId: "ref-chicken", name: "Chicken, breast, raw", nutrition: { protein: 23, carbs: 0, fat: 1.2 }, kind: "catalog" as const, catalogFoodId: 101, catalogRevisionId: 501 },
  { refId: "ref-rice", name: "Rice, white, long-grain, cooked", nutrition: { protein: 2.7, carbs: 28, fat: 0.3 }, kind: "catalog" as const, catalogFoodId: 102, catalogRevisionId: 502 },
];

const ctx = vi.hoisted(() => ({
  activeUser: "",
  db: null as MockDb | null,
  avoidNames: ["Salmon"] as string[],
  avoidAllergens: ["peanut"] as string[],
  textModSpy: null as ReturnType<typeof vi.fn> | null,
  mediaModSpy: null as ReturnType<typeof vi.fn> | null,
  failNextRecipeItemsInsert: false,
  failNextSocialProfileSelect: false,
  admittedFacts: [] as typeof DEFAULT_FACTS,
  later: [] as Array<() => Promise<void>>,
}));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: ctx.activeUser, client: ctx.db!.client })),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => ctx.db!.client) }));
vi.mock("@/lib/server/account-day", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day")),
  accountDay: vi.fn(async () => ({ date: "2026-12-12", source: "client" as const })),
}));
vi.mock("@/lib/server/constraints", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/constraints")>("@/lib/server/constraints")),
  getRuleReviewStatus: vi.fn(async () => ({ required: false, rules: [], rev: 1 })),
}));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({
    rev: 1, instances: [],
    profile: {
      avoid_allergens: ctx.avoidAllergens, banned_categories: [], required_categories: [], disliked_ingredients: [],
      cuisines_preferred: [], profileIds: [], profileRules: { hardRules: [], allergenExclusions: [] },
    },
  })),
}));
vi.mock("@/lib/server/rules-clock", () => ({ readRulesToken: vi.fn(async () => ({ rulesVersion: 1, evidenceVersion: 1 })) }));
vi.mock("@/lib/server/avoid-list", () => ({ readAvoidListNames: vi.fn(async () => ctx.avoidNames) }));
vi.mock("@/lib/server/candidate-foods", () => ({
  candidateFoods: vi.fn(async () => ({
    world: "closed" as const, token: { rulesVersion: 1, evidenceVersion: 1 },
    admittedRefIds: ctx.admittedFacts.map((f) => f.refId), admittedUniverseIds: [], excluded: [], flags: [], admittedFacts: ctx.admittedFacts,
  })),
}));
vi.mock("@/lib/server/after-response", () => ({ afterResponse: (task: () => Promise<void>) => { ctx.later.push(task); } }));
vi.mock("@/lib/server/universe-refs", () => ({ universeFoodRefs: vi.fn(async () => ({})) }));
vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  const textFn = vi.fn(async (args: { text: string }) => {
    const lower = args.text.toLowerCase();
    if (lower.includes("toxic_slur") || lower.includes("free crypto")) {
      return { passed: false, spectrumScore: 28, domainOk: false, visualOk: true, reasonCodes: ["toxic_or_spam"] };
    }
    if (lower.includes("earned") || lower.includes("banter")) {
      return { passed: true, spectrumScore: 52, domainOk: true, visualOk: true, reasonCodes: ["witty_banter_above_threshold"] };
    }
    return { passed: true, spectrumScore: 82, domainOk: true, visualOk: true, reasonCodes: ["helpful_jadas_content"] };
  });
  const mediaFn = vi.fn(async (args: { caption: string }) => {
    const lower = args.caption.toLowerCase();
    if (lower.includes("nudity_blocked")) return { passed: false, spectrumScore: 15, domainOk: true, visualOk: false, reasonCodes: ["explicit_nudity"] };
    if (lower.includes("swimwear")) return { passed: true, spectrumScore: 68, domainOk: true, visualOk: true, reasonCodes: ["non_sexual_swimwear"] };
    return { passed: true, spectrumScore: 85, domainOk: true, visualOk: true, reasonCodes: ["food_photo_verified"] };
  });
  ctx.textModSpy = textFn;
  ctx.mediaModSpy = mediaFn;
  return { ...actual, moderateSocialText: textFn, moderateSocialMedia: mediaFn };
});

import * as profileRoute from "@/app/api/social/profile/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

async function setupAdultUsers() {
  ctx.activeUser = USER_1;
  await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", {
    handle: "sweet_chef", displayName: "Sweet Chef", bio: "High protein berry oats and iced matcha every morning",
    tribe: "sweet", city: "Austin", birthDate: "1992-04-10",
  }));
  ctx.activeUser = USER_2;
  await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", {
    handle: "salty_grill", displayName: "Salty Grill", bio: "Budget meal prep bowls under $8 around Los Angeles",
    tribe: "salty", city: "Los Angeles", birthDate: "1990-08-20",
  }));
  ctx.activeUser = USER_1;
}

const postRecipe = async (body: Record<string, unknown>) =>
  (await (await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", body))).json()).post.id as string;
const saveRecipe = (id: string) =>
  interactRoute.POST(req(`${BASE_URL}/posts/${id}/interact`, "POST", { action: "save_recipe" }), idParam(id));

describe("JADOS social end-to-end route behavior", () => {
  beforeEach(() => {
    resetRateLimits();
    ctx.db = createMockDb({ attachLogItems: true, per100g: (id) => ctx.admittedFacts.find((f) => f.refId === id)?.nutrition });
    ctx.db.setOnQuery(({ mode, key, filters }) => {
      if (mode === "select" && key === "social.profiles" && ctx.failNextSocialProfileSelect && filters.some((f) => f.kind === "in" && f.col === "public_profile_id")) {
        ctx.failNextSocialProfileSelect = false;
        return { data: null, error: { message: "Transient profiles read failure" } };
      }
      if (mode === "insert" && key === "public.recipe_items" && ctx.failNextRecipeItemsInsert) {
        ctx.failNextRecipeItemsInsert = false;
        return { data: null, error: { message: "Simulated recipe_items failure" } };
      }
    });
    ctx.activeUser = USER_1;
    ctx.avoidNames = ["Salmon"];
    ctx.avoidAllergens = ["peanut"];
    ctx.failNextRecipeItemsInsert = false;
    ctx.failNextSocialProfileSelect = false;
    ctx.admittedFacts = [...DEFAULT_FACTS];
    ctx.textModSpy?.mockClear();
    ctx.mediaModSpy?.mockClear();
  });

  it("handles profile creation, 409 handle conflict, < 4.5 bio rejection without raw audit text, and auto-joins tribe circle", async () => {
    const badRes = await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", { handle: "toxic_chef", displayName: "Spammer", bio: "Join free crypto pumps now", tribe: "sweet", birthDate: "1992-04-10" }));
    expect(badRes.status).toBe(422);
    expect(await badRes.json()).toMatchObject({ error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE });
    expect(JSON.stringify(ctx.db!.tables["social.moderation_audit"])).not.toContain("free crypto");

    await setupAdultUsers();
    expect((await (await circlesRoute.GET(req(`${BASE_URL}/circles`))).json()).circles.find((c: { slug: string }) => c.slug === "sugar").joined).toBe(true);
    expect((await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", { handle: "salty_grill", displayName: "Copycat", bio: "Overnight oats", tribe: "sweet" }))).status).toBe(409);
  });

  it("computes Flex Chips strictly from consented data and immediately deletes badge on consent revocation", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const refChickenId = "90000000-0000-4000-8000-000000000001";
    // Every second day since 1 March, from 180 lb down to 164 lb.
    for (let i = 0; i <= 143; i += 1) {
      db.tables["public.weigh_ins"].push({ user_id: USER_1, local_date: new Date(Date.UTC(2026, 2, 1 + i * 2)).toISOString().slice(0, 10),
        value: Math.round((180 - (i * 16) / 143) * 10) / 10, unit: "lb", source_kind: "manual" });
    }
    db.tables["public.user_settings"].push({ user_id: USER_1, height_cm: 178, weight_unit: "lb" });
    db.tables["public.food_refs"].push({ id: refChickenId, kind: "catalog", catalog_food_id: 101, user_food_id: null });
    db.tables["public.catalog_foods"].push({ id: 101, source: "fdc_sr_legacy", source_id: "171077" });
    db.tables["public.catalog_food_revisions"].push({ id: 501, catalog_food_id: 101, description: "Chicken, breast, raw", is_active: true });
    db.tables["public.user_price_quotes"].push({
      id: "q1", user_id: USER_1, food_key: `["${refChickenId}"]`, store_id: "s1", store_name: "Market",
      basis: "per_weight", amount: 3.71, quantity: 1, unit: "lb", grams_per_unit: 100, currency: "USD",
      source: "manual", observed_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z", deleted_at: null,
    }, {
      // A newer price from a receipt: others see this badge, so it stays out.
      id: "q2", user_id: USER_1, food_key: `["${refChickenId}"]`, store_id: null, store_name: "Market",
      basis: "per_weight", amount: 9.99, quantity: 1, unit: "lb", grams_per_unit: 100, currency: "USD",
      source: "receipt", observed_at: "2026-12-05T00:00:00Z", created_at: "2026-12-05T00:00:00Z", deleted_at: null,
    });
    for (const [idx, day] of ["2026-12-10", "2026-12-11", "2026-12-12"].entries()) {
      db.tables["public.log_entries"].push({ id: `log-${idx}`, user_id: USER_1, local_date: day, deleted_at: null });
      db.tables["public.log_items"].push({ log_entry_id: `log-${idx}`, seq: 0, qty: 200, unit: "g", grams: 200, food_ref_id: refChickenId, food_revision_id: 501 });
    }

    const enabledRes = await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", {
      handle: "sweet_chef", displayName: "Sweet Chef", bio: "High protein berry oats and iced matcha every morning",
      tribe: "sweet", consents: { weight_milestone: true, avg_meal_cost: true, active_streak: true },
    }));
    expect(enabledRes.status).toBe(200);
    const enabledJson = await enabledRes.json();
    expect(enabledJson.badges).toEqual(expect.arrayContaining([
      expect.objectContaining({ metric: "weight_milestone", displayValue: "Down 15 lb since March 2026" }),
      expect.objectContaining({ metric: "avg_meal_cost", displayValue: "$7.42 / meal" }),
      expect.objectContaining({ metric: "active_streak", displayValue: "3-day active streak" }),
    ]));
    expect(enabledJson.weightBadgeOff).toBe(false);
    const answers = db.tables["public.constraint_profiles"];
    answers.push({ user_id: USER_1, conditions: ["Pregnant"] });
    const held = await (await profileRoute.GET(req(`${BASE_URL}/profile`))).json();
    expect(held.weightBadgeOff).toBe(true);
    expect(held.badges.map((b: { metric: string }) => b.metric)).not.toContain("weight_milestone");
    answers.pop();
    const serialized = JSON.stringify(enabledJson).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "");
    expect(serialized).not.toContain("180");
    expect(serialized).not.toContain("164");

    const revokedJson = await (await profileRoute.PUT(req(`${BASE_URL}/profile`, "PUT", {
      handle: "sweet_chef", displayName: "Sweet Chef", bio: "High protein berry oats and iced matcha every morning",
      tribe: "sweet", consents: { weight_milestone: false },
    }))).json();
    expect(revokedJson.badges.some((b: { metric: string }) => b.metric === "weight_milestone")).toBe(false);
    expect(db.tables["social.profile_badges"].some((r) => r.metric === "weight_milestone")).toBe(false);

    ctx.activeUser = USER_2;
    const pubJson = await (await handleRoute.GET(req(`${BASE_URL}/profiles/sweet_chef`), handleParam("sweet_chef"))).json();
    expect(pubJson.profile.badges.some((b: { metric: string }) => b.metric === "weight_milestone")).toBe(false);
    expect(pubJson.profile.badges.some((b: { metric: string }) => b.metric === "active_streak")).toBe(true);
  });

  it("validates upload-url caps and gates post creation on JADOS < 4.5, witty >= 4.5 banter, and swimwear vs nudity", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const profAId = String(db.tables["social.profiles"][0].public_profile_id);

    expect((await uploadRoute.POST(req(`${BASE_URL}/media/upload-url`, "POST", { mimeType: "image/jpeg", byteLength: 13 * 1024 * 1024 }))).status).toBe(400);
    expect((await uploadRoute.POST(req(`${BASE_URL}/media/upload-url`, "POST", { mimeType: "video/mp4", byteLength: 10 * 1024 * 1024, durationSec: 65 }))).status).toBe(400);
    const upJson = await (await uploadRoute.POST(req(`${BASE_URL}/media/upload-url`, "POST", { mimeType: "image/jpeg", byteLength: 2 * 1024 * 1024 }))).json();
    expect(upJson.path).toMatch(new RegExp(`^${profAId}/[0-9a-f-]+\\.jpg$`));

    db.storageFiles.set(upJson.path, photoFile());
    const rejText = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "toxic_slur roast session", mediaPath: upJson.path,
      mimeType: "image/jpeg", previewFramesBase64: ["ZmFrZS1qcGc="], tribe: "sweet",
    }));
    expect(rejText.status).toBe(422);
    expect(await rejText.json()).toMatchObject({ error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE });
    expect(db.storageFiles.size).toBe(0);
    expect(JSON.stringify(db.tables["social.moderation_audit"])).not.toContain("toxic_slur");

    const nudePath = `${profAId}/nude.jpg`;
    db.storageFiles.set(nudePath, photoFile());
    const rejMedia = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "nudity_blocked check", mediaPath: nudePath,
      mimeType: "image/jpeg", previewFramesBase64: ["ZmFrZS1qcGc="], tribe: "sweet",
    }));
    expect(rejMedia.status).toBe(422);
    expect((await rejMedia.json()).message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(db.storageFiles.size).toBe(0);

    const swimPath = `${profAId}/swimwear.jpg`;
    db.storageFiles.set(swimPath, photoFile());
    const okSwim = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "Beach swimwear recovery day — sweaty leg workout earned this meal!",
      mediaPath: swimPath, mimeType: "image/jpeg", previewFramesBase64: ["ZmFrZS1qcGc="], tribe: "sweet", city: "Austin", tags: ["workout", "swimwear"],
    }));
    expect(okSwim.status).toBe(201);
    const okSwimJson = await okSwim.json();
    expect(okSwimJson.post.spectrumScore).toBe(52);
    expect(okSwimJson.post.mediaUrl).toContain("?ttl=300");
  });

  it("keeps meals above $8 and meals without a price out of Under $8 Meals, also from its own members", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const post = (caption: string, mealCostCents?: number) => postRecipe({
      kind: "recipe", caption, tribe: "salty", mealCostCents,
      recipePayload: { title: caption, ingredients: [{ name: "Chicken, breast, raw", grams: 170 }] },
    });
    const cheap = await post("Chicken bowl", 800);
    await post("Chicken feast", 2500);
    await post("Chicken plate");
    const author = ctx.db!.tables["social.profiles"].find((p) => p.user_id === USER_2)!;
    ctx.db!.tables["social.circle_members"].push({ circle_id: "c-under8", public_profile_id: author.public_profile_id });

    ctx.activeUser = USER_1;
    const feed = await (await feedRoute.GET(req(`${BASE_URL}/feed?circle=under-8-meals`))).json();
    expect(feed.items.map((p: { id: string }) => p.id)).toEqual([cheap]);
  });

  it("reviews the stored file of every kind of post, and refuses one whose type or kind says otherwise", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const mine = String(db.tables["social.profiles"][0].public_profile_id);
    const STORED = photoFile(), PREVIEW = "cHJldmlldy1mcmFtZQ==";
    const send = async (kind: string, file: string, mimeType?: string) => {
      const mediaPath = `${mine}/${kind}-${file}`; db.storageFiles.set(mediaPath, file.endsWith(".webm") ? base64(extraWebm()) : STORED); ctx.mediaModSpy!.mockClear();
      const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
        kind, caption: "Lunch", tribe: "sweet", mediaPath, previewFramesBase64: [PREVIEW], ...(mimeType ? { mimeType } : {}) }));
      return { status: res.status, reviewed: JSON.stringify(ctx.mediaModSpy!.mock.calls) };
    };
    for (const kind of ["photo", "recipe", "routine", "tip"]) {
      const sent = await send(kind, "a.jpg");
      expect([kind, sent.status]).toEqual([kind, 201]); expect(sent.reviewed).toContain(STORED);
    }
    const refused: Array<[string, string, string?]> = [
      ["tip", "b.jpg", "video/mp4"], ["photo", "c.mp4", "video/mp4"], ["recipe", "d.mp4"], ["video", "e.jpg", "video/mp4"],
      ["video", "f.jpg", "image/jpeg"], ["video", "g.mp4", "image/jpeg"], ["video", "h.mp4"],
      ["video", "j.mp4", "video/webm"], ["tip", "k.mp4", "image/jpeg"],
      ["tip", "l.webm", "video/webm"], ["photo", "m.constructor", "video/mp4"],
    ];
    for (const args of refused) expect([args, (await send(...args)).status]).toEqual([args, 400]);
    // Refused before the server took the file in: nothing is published, and the daily sweep clears the upload.
    expect(db.tables["social.posts"]).toHaveLength(4);
    expect((await send("video", "i.webm", "video/webm")).status).toBe(201);
  });

  it("keeps the servings, steps and credit of a recipe, and reviews every word of them", async () => {
    await setupAdultUsers();
    const recipe = { title: "Rice pot", ingredients: [{ name: "Rice", grams: 400 }], servings: 4, steps: ["Rinse the rice", "Simmer for 12 minutes"] };
    const send = (over: Record<string, unknown>) => postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "recipe", caption: "Rice for four", tribe: "sweet", recipePayload: { ...recipe, ...over } }));
    const credit = { name: "Grandma's notebook", url: "https://recipes.example/rice" };
    const res = await send({ credit });
    expect(res.status).toBe(201);
    expect((await res.json()).post.recipePayload).toMatchObject({ ...recipe, credit });
    const { text } = ctx.textModSpy!.mock.lastCall![0] as { text: string };
    for (const part of [...recipe.steps, credit.name, credit.url]) expect(text).toContain(part);
    expect((await send({ credit: { name: "Free crypto kitchen" } })).status).toBe(422);
    for (const bad of [{ servings: 0 }, { servings: 1.5 }, { servings: 25 }, { credit: { name: "" } }, { credit: { name: "x", url: "http://recipes.example" } },
      { credit: { name: "x", url: "javascript:alert(1)" } }, { credit: { name: "x", url: "https://bank.example@evil.example/" } }]) {
      expect((await send(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(ctx.db!.tables["social.posts"]).toHaveLength(1);
    // The stored link is the one a browser opens, on any page.
    const odd = await send({ credit: { name: "x", url: "https:/recipes.example/../rice" } });
    expect((await odd.json()).post.recipePayload.credit.url).toBe("https://recipes.example/rice");
  });

  it("publishes under a name the upload link does not reach, so a reviewed file cannot be swapped", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mine = String(db.tables["social.profiles"][0].public_profile_id);
    const mediaPath = `${mine}/up.jpg`, posterPath = `${mine}/poster.jpg`;
    const post = (over: Record<string, unknown> = {}) => postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "Lunch", tribe: "sweet", mediaPath, posterPath, mimeType: "image/jpeg", ...over }));
    const [reviewed, poster, swapped] = [1, 2, 3].map(photoFile);
    db.storageFiles.set(mediaPath, reviewed); db.storageFiles.set(posterPath, poster);
    expect((await post()).status).toBe(201);
    const [row] = db.tables["social.posts"] as Array<{ media_path: string; poster_path: string }>;
    for (const taken of [row.media_path, row.poster_path]) expect(taken).toMatch(new RegExp(`^${mine}/[0-9a-f-]{36}\\.jpg$`));
    expect(db.storageFiles.has(mediaPath)).toBe(false); expect(db.storageFiles.has(posterPath)).toBe(false);
    expect((await post()).status).toBe(400);
    db.storageFiles.set(mediaPath, swapped); db.storageFiles.set(posterPath, swapped);
    expect((await post({ kind: "video" })).status).toBe(400);
    expect(db.storageFiles.get(row.media_path)).toBe(reviewed); expect(db.storageFiles.get(row.poster_path)).toBe(poster);
    // Neither published file can be posted again, moved away or cleaned up by a refused request.
    for (const over of [{ mediaPath: row.media_path }, { mediaPath: row.poster_path }, { posterPath: row.media_path }, { mediaPath: row.media_path, kind: "video" }]) {
      expect((await post(over)).status).toBe(400);
    }
    expect(db.storageFiles.get(row.media_path)).toBe(reviewed); expect(db.storageFiles.get(row.poster_path)).toBe(poster);
    expect(db.tables["social.posts"]).toHaveLength(1);
  });

  it("stores the picture and sound of every accepted type, and reviews a photo as it is stored", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mine = String(db.tables["social.profiles"][0].public_profile_id);
    const files: Array<[string, string, Uint8Array, string?]> = [
      ["jpg", "image/jpeg", extraJpeg(6)], ["png", "image/png", extraPng(6)], ["webp", "image/webp", extraWebp(6)],
      ["mp4", "video/mp4", extraMp4()], ["mov", "video/quicktime", extraMp4({ brand: "qt  " })], ["webm", "video/webm", extraWebm()],
      ["mp4", "video/mp4", extraFragments()], ["webm", "video/webm", extraWebm(true)],
      // The name of a file can say another type than the file is.
      ["jpg", "image/jpeg", extraWebp(), "image/webp"], ["mp4", "video/mp4", extraWebm(), "video/webm"],
    ];
    for (const [ending, mimeType, file, storedType = mimeType] of files) {
      ctx.mediaModSpy!.mockClear();
      const isVideo = mimeType.startsWith("video/"), mediaPath = `${mine}/up.${ending}`, posterPath = isVideo ? `${mine}/poster.jpg` : null;
      db.storageFiles.set(mediaPath, base64(file)); if (posterPath) db.storageFiles.set(posterPath, base64(extraJpeg()));
      // A phone can send the picture of a video twice: as a file, and to be reviewed.
      const previewFramesBase64 = isVideo ? [base64(extraJpeg())] : [];
      const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
        kind: isVideo ? "video" : "photo", caption: "Lunch", tribe: "sweet", mediaPath, posterPath, mimeType, previewFramesBase64 }));
      expect([mimeType, res.status]).toEqual([mimeType, 201]);
      const row = db.tables["social.posts"].at(-1) as { media_path: string; poster_path: string | null; mime_type: string };
      expect(row.mime_type).toBe(storedType);
      const shown = [row.media_path, row.poster_path].filter((p): p is string => p !== null);
      // Nothing else is left behind, and what is left has only the picture and sound.
      expect([...db.storageFiles.keys()].sort()).toEqual([...shown].sort());
      for (const path of shown) expect(Buffer.from(db.storageFiles.get(path)!, "base64").toString("latin1")).not.toContain(EXTRA);
      expect(db.uploads.find((u) => u.path === row.media_path)?.contentType).toBe(storedType);
      const { images } = ctx.mediaModSpy!.mock.calls[0][0] as { images: { dataBase64: string }[] };
      expect(images.map((i) => i.dataBase64)).toEqual([db.storageFiles.get(row.poster_path ?? row.media_path)]);
      db.storageFiles.clear();
    }
  });

  it("refuses a photo, video or video picture it cannot read, and keeps nothing of it", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mine = String(db.tables["social.profiles"][0].public_profile_id);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cut = (file: Uint8Array) => base64(file.slice(0, 60)), video = base64(extraMp4());
    const refused: Array<[string, string, string?]> = [
      ["jpg", cut(extraJpeg())], ["png", cut(extraPng())], ["webp", cut(extraWebp())], ["mp4", cut(extraMp4())], ["mov", cut(extraMp4())],
      ["webm", cut(extraWebm())], ["jpg", video], ["mp4", photoFile()], ["mp4", video, cut(extraJpeg())], ["mp4", video, video],
    ];
    for (const [ending, media, poster] of refused) {
      const kind = /jpg|png|webp/.test(ending) ? "photo" : "video", mediaPath = `${mine}/up.${ending}`, posterPath = poster ? `${mine}/poster.jpg` : null;
      db.storageFiles.set(mediaPath, media); if (posterPath) db.storageFiles.set(posterPath, poster!);
      const mimeType = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" }[ending];
      const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
        kind, caption: "Lunch", tribe: "sweet", mediaPath, posterPath, mimeType, previewFramesBase64: [photoFile()] }));
      expect([ending, res.status, (await res.json()).error]).toEqual([ending, 415, "unreadable_media"]);
      expect(db.storageFiles.size).toBe(0);
    }
    expect(db.tables["social.posts"]).toHaveLength(0); expect(ctx.mediaModSpy).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("publishes nothing when storage fails halfway, and tries a cleanup twice", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mediaPath = `${String(db.tables["social.profiles"][0].public_profile_id)}/up.jpg`;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const post = () => {
      db.storageFiles.clear(); db.storageFiles.set(mediaPath, photoFile());
      return postsRoute.POST(req(`${BASE_URL}/posts`, "POST", { kind: "photo", caption: "Lunch", tribe: "sweet", mediaPath, mimeType: "image/jpeg" }));
    };
    for (const [step, left] of [["move", [mediaPath]], ["download", []], ["upload", []]] as const) {
      db.failStorage.add(step);
      expect([step, (await post()).status]).toEqual([step, 503]);
      expect([...db.storageFiles.keys()]).toEqual(left);
    }
    expect(db.tables["social.posts"]).toHaveLength(0);
    log.mockClear(); db.failStorage.add("remove");
    expect((await post()).status).toBe(201);
    expect([...db.storageFiles.keys()]).toEqual([db.tables["social.posts"][0].media_path]); expect(log).not.toHaveBeenCalled();
    db.failRemoveBuckets.add("social-media");
    expect((await post()).status).toBe(201);
    expect(log).toHaveBeenCalledWith("social media cleanup failed", expect.objectContaining({ files: 1 }));
    log.mockRestore();
  });

  it("takes a photo as its own picture once, and refuses a video as its own picture", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mine = String(db.tables["social.profiles"][0].public_profile_id);
    const post = (kind: string, path: string, mimeType: string) => postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind, caption: "Lunch", tribe: "sweet", mediaPath: path, posterPath: path, mimeType, previewFramesBase64: [photoFile()] }));
    db.storageFiles.set(`${mine}/clip.mp4`, base64(extraMp4()));
    expect((await post("video", `${mine}/clip.mp4`, "video/mp4")).status).toBe(400);
    expect([...db.storageFiles.keys()]).toEqual([`${mine}/clip.mp4`]);
    db.storageFiles.clear(); db.storageFiles.set(`${mine}/up.jpg`, photoFile());
    expect((await post("photo", `${mine}/up.jpg`, "image/jpeg")).status).toBe(201);
    const [row] = db.tables["social.posts"];
    expect(row.poster_path).toBe(row.media_path); expect([...db.storageFiles.keys()]).toEqual([row.media_path]);
    expect((ctx.mediaModSpy!.mock.calls[0][0] as { images: unknown[] }).images).toHaveLength(1);
  });

  it("refuses another spelling of a stored file, and the profile picture, before it moves anything", async () => {
    await setupAdultUsers();
    const db = ctx.db!, profile = db.tables["social.profiles"][0], mine = String(profile.public_profile_id);
    profile.avatar_path = `${mine}/avatar.jpg`;
    const spellings = [`${mine}//up.jpg`, `${mine}/./up.jpg`, `${mine}/sub/up.jpg`, `${mine}/`, `${mine}/a%2Fup.jpg`, `${mine}/avatar.jpg`];
    for (const path of [`${mine}/up.jpg`, ...spellings]) db.storageFiles.set(path, "c3RvcmVk");
    const before = [...db.storageFiles.keys()];
    for (const path of spellings) for (const over of [{ mediaPath: path }, { mediaPath: `${mine}/up.jpg`, posterPath: path }]) {
      const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
        kind: "photo", caption: "Lunch", tribe: "sweet", mimeType: "image/jpeg", ...over }));
      expect([over, res.status]).toEqual([over, 400]);
    }
    expect([...db.storageFiles.keys()]).toEqual(before); expect(db.tables["social.posts"]).toHaveLength(0);
  });

  it("leaves a second request's files alone when the first one already took the upload", async () => {
    await setupAdultUsers();
    const db = ctx.db!, mine = String(db.tables["social.profiles"][0].public_profile_id), posterPath = `${mine}/poster.jpg`;
    db.storageFiles.set(posterPath, "cG9zdGVy");
    const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "Lunch", tribe: "sweet", mediaPath: `${mine}/gone.jpg`, posterPath, mimeType: "image/jpeg" }));
    expect(res.status).toBe(400);
    expect(db.storageFiles.get(posterPath)).toBe("cG9zdGVy");
  });

  it("maxCostCents keeps the feed and any circle to meals with a price of at most that, and refuses a price that is no number", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const post = (caption: string, city: string, mealCostCents?: number) => postRecipe({
      kind: "recipe", caption, tribe: "salty", city, mealCostCents,
      recipePayload: { title: caption, ingredients: [{ name: "Chicken, breast, raw", grams: 170 }] },
    });
    const cheapInLa = await post("Chicken bowl", "LA", 800);
    const cheapInAustin = await post("Chicken wrap", "Austin", 450);
    await post("Chicken feast", "LA", 801);
    await post("Chicken plate", "LA");

    ctx.activeUser = USER_1;
    const ids = async (query: string) =>
      ((await (await feedRoute.GET(req(`${BASE_URL}/feed?${query}`))).json()).items as { id: string }[]).map((p) => p.id).sort();
    expect(await ids("maxCostCents=800")).toEqual([cheapInLa, cheapInAustin].sort());
    expect(await ids("circle=la-lunches&maxCostCents=800")).toEqual([cheapInLa]);
    for (const bad of ["cheap", "-1", "8.5", ""]) {
      expect((await feedRoute.GET(req(`${BASE_URL}/feed?maxCostCents=${bad}`))).status).toBe(400);
    }
  });

  it("supports feed filtering/pagination and enforces recipe cloning dietary/Avoid safety", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const safePostId = await postRecipe({
      kind: "recipe", caption: "My $6 LA grilled chicken rice bowl", tribe: "salty", city: "LA", tags: ["mealprep", "budget"], mealCostCents: 600,
      recipePayload: {
        title: "LA Chicken Rice Bowl", kcal: 540, proteinG: 46, carbsG: 58, fatG: 11,
        ingredients: [{ name: "Chicken, breast, raw", grams: 170 }, { name: "Rice, white, long-grain, cooked", grams: 180 }],
        steps: ["Season chicken", "Grill and serve over rice"],
      },
    });
    const salmonPostId = await postRecipe({
      kind: "recipe", caption: "Salmon dinner bowl", tribe: "salty", city: "LA", tags: ["mealprep"],
      mealCostCents: 750, recipePayload: { title: "Salmon Bowl", ingredients: [{ name: "Salmon", grams: 160 }] },
    });
    const pbPostId = await postRecipe({ kind: "recipe", caption: "Peanut shake", tribe: "sweet", recipePayload: { title: "Peanut Shake", ingredients: [{ name: "Peanut Butter", grams: 32 }] } });
    const unverifiedPostId = await postRecipe({ kind: "recipe", caption: "Mystery shake", tribe: "sweet", recipePayload: { title: "Mystery Shake", ingredients: [{ name: "Mystery Unverified Powder", grams: 40 }] } });

    ctx.activeUser = USER_1;
    const f1 = await (await feedRoute.GET(req(`${BASE_URL}/feed?filter=salty&circle=under-8-meals&city=Los%20Angeles&limit=1`))).json();
    expect(f1.items).toHaveLength(1);
    const f2 = await (await feedRoute.GET(req(`${BASE_URL}/feed?filter=salty&circle=under-8-meals&city=Los%20Angeles&limit=1&cursor=${encodeURIComponent(f1.nextCursor)}`))).json();
    expect(f2.items).toHaveLength(1);
    expect(f2.items[0].id).not.toBe(f1.items[0].id);

    for (const [id, err] of [[salmonPostId, "recipe_policy_blocked"], [pbPostId, "recipe_policy_blocked"], [unverifiedPostId, "recipe_unverified"]] as const) {
      const res = await saveRecipe(id);
      expect(res.status).toBe(422);
      expect((await res.json()).error).toBe(err);
    }
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(0);

    const safeJson = await (await saveRecipe(safePostId)).json();
    expect(safeJson.cloned.ingredientCount).toBe(2);
    expect(ctx.db!.tables["public.recipe_revisions"][0].nutrients_per_serving).toEqual({ protein: 43.96, carbohydrate: 50.4, fat_total: 2.58, energy_kcal: 400.66 });
    const repeatJson = await (await saveRecipe(safePostId)).json();
    expect(repeatJson.cloned).toMatchObject({ recipeId: safeJson.cloned.recipeId, revisionId: safeJson.cloned.revisionId });
    // The phone's Recipes list reads the change log, so a recipe without a row there is never shown.
    expect(ctx.db!.tables["public.change_log"]).toMatchObject([{ user_id: USER_1, entity: "recipes", entity_key: safeJson.cloned.recipeId, op: "create" }]);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_items"]).toHaveLength(2);

    ctx.activeUser = USER_2;
    const missingGramsId = await postRecipe({ kind: "recipe", caption: "No grams recipe", tribe: "salty", recipePayload: { title: "No Grams Chicken", ingredients: [{ name: "Chicken, breast, raw" }] } });
    const fuzzySwapId = await postRecipe({ kind: "recipe", caption: "Fuzzy chicken name", tribe: "salty", recipePayload: { title: "Fuzzy Chicken", ingredients: [{ name: "Chicken", grams: 170 }] } });
    const tamperedId = await postRecipe({
      kind: "recipe", caption: "Tampered macro claims", tribe: "salty",
      recipePayload: {
        title: "Tampered Chicken Rice", kcal: 9999, proteinG: 999, carbsG: 999, fatG: 999,
        ingredients: [{ name: "Chicken, breast, raw", grams: 100 }, { name: "Rice, white, long-grain, cooked", grams: 100 }],
      },
    });

    ctx.activeUser = USER_1;
    for (const id of [missingGramsId, fuzzySwapId]) {
      const res = await saveRecipe(id);
      expect(res.status).toBe(422);
      expect((await res.json()).error).toBe("recipe_unverified");
    }

    ctx.failNextRecipeItemsInsert = true;
    expect((await saveRecipe(tamperedId)).status).toBe(503);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_revisions"]).toHaveLength(1);

    const tamperedJson = await (await saveRecipe(tamperedId)).json();
    expect(ctx.db!.tables["public.recipe_revisions"].find((r) => r.id === tamperedJson.cloned.revisionId)?.nutrients_per_serving)
      .toEqual({ protein: 25.7, carbohydrate: 28, fat_total: 1.5, energy_kcal: 228.3 });

    // Removed from Recipes, then saved again: a new recipe, once.
    ctx.db!.tables["public.recipes"].find((r) => r.id === tamperedJson.cloned.recipeId)!.deleted_at = "2026-12-12T12:00:00Z";
    const againJson = await (await saveRecipe(tamperedId)).json();
    expect(againJson.cloned.recipeId).not.toBe(tamperedJson.cloned.recipeId);
    expect((await (await saveRecipe(tamperedId)).json()).cloned.recipeId).toBe(againJson.cloned.recipeId);
  });

  it("makes a new recipe when the phone has removed the saved one and the server does not know it yet", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const postId = await postRecipe({ kind: "recipe", caption: "Chicken bowl", tribe: "salty", recipePayload: { title: "Chicken bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 170 }] } });
    ctx.activeUser = USER_1;
    const save = async (removed?: string[]) => {
      const res = await interactRoute.POST(req(`${BASE_URL}/posts/${postId}/interact`, "POST", { action: "save_recipe", removed }), idParam(postId));
      return res.ok ? (await res.json()).cloned.recipeId as string : res.status;
    };
    const first = await save() as string;
    expect(await save(["another-recipe"])).toBe(first);
    const second = await save([first]) as string;
    expect(second).not.toBe(first);
    expect(await save([first])).toBe(second);

    // The late removal reaches the first recipe only.
    ctx.db!.tables["public.recipes"].find((r) => r.id === first)!.deleted_at = "2026-12-24T01:00:00Z";
    expect(await save()).toBe(second);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(2);
    expect(await save(Array.from({ length: 101 }, () => first))).toBe(400);
  });

  it("answers saved only for a recipe that the phone can get, and never fails a stored one", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const postId = await postRecipe({ kind: "recipe", caption: "Chicken bowl", tribe: "salty", recipePayload: { title: "Chicken bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 170 }] } });
    ctx.activeUser = USER_1;
    const db = ctx.db!;
    ctx.later.length = 0;

    // The recipe is stored, so a failed mark on the post is no failed save. The mark follows after the answer.
    db.failOps.add("upsert:social.post_reactions");
    expect((await saveRecipe(postId)).status).toBe(200);
    expect(db.tables["public.recipes"]).toHaveLength(1);
    expect(db.tables["social.post_reactions"]).toHaveLength(0);
    db.failOps.clear();
    vi.useFakeTimers();
    try {
      const marked = Promise.all(ctx.later.map((task) => task()));
      await vi.runAllTimersAsync();
      await marked;
    } finally { vi.useRealTimers(); }
    expect(db.tables["social.post_reactions"]).toMatchObject([{ post_id: postId, kind: "save_recipe" }]);

    // Without a change-log row no phone shows the recipe. A failed read, or a writer that wrote nothing, is not "saved".
    db.tables["public.change_log"] = [];
    db.failOps.add("select:public.change_log");
    expect((await saveRecipe(postId)).status).toBe(503);
    db.failOps.clear();
    expect((await saveRecipe(postId)).status).toBe(503); // The test writer answers "unsupported" to an update.
    expect(db.tables["public.recipes"]).toHaveLength(1);
  });

  it("keeps a city circle to its own city and its members when another city is typed", async () => {
    await setupAdultUsers();
    ctx.activeUser = USER_2;
    const post = (caption: string, city?: string) => postRecipe({
      kind: "recipe", caption, tribe: "salty", city,
      recipePayload: { title: caption, ingredients: [{ name: "Chicken, breast, raw", grams: 170 }] },
    });
    const noCity = await post("Bowl from an LA author");
    const inLa = await post("Echo Park bowl", "LA");
    const inAustin = await post("Austin bowl", "Austin");

    ctx.activeUser = USER_1;
    const ids = async (query: string) =>
      ((await (await feedRoute.GET(req(`${BASE_URL}/feed?${query}`))).json()).items as { id: string }[]).map((p) => p.id).sort();
    expect(await ids("city=Austin")).toEqual([inAustin]);
    expect(await ids("circle=la-lunches")).toEqual([noCity, inLa].sort());
    expect(await ids("circle=la-lunches&city=Austin")).toEqual([]);

    const author = ctx.db!.tables["social.profiles"].find((p) => p.user_id === USER_2)!;
    ctx.db!.tables["social.circle_members"].push({ circle_id: "c-la", public_profile_id: author.public_profile_id });
    expect(await ids("circle=la-lunches&city=Austin")).toEqual([inAustin]);
  });

  it("paginates 110 synthetic posts across 4 pages via /api/social/feed with 0 repeats and rejects malformed cursors with 400", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const authorIds: string[] = [];
    for (let a = 0; a < 15; a += 1) {
      const pid = `88888888-0000-4000-8000-${String(a + 1).padStart(12, "0")}`;
      authorIds.push(pid);
      seedAccount(db, { userId: `77777777-0000-4000-8000-${String(a + 1).padStart(12, "0")}`, profileId: pid, handle: `feed_author_${a}`, birthDate: "1990-01-01", tribe: "salty", city: "Los Angeles" });
    }
    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");
    for (let i = 0; i < 110; i += 1) {
      seedPost(db, {
        id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, author_profile_id: authorIds[i % authorIds.length],
        caption: `Synthetic feed post ${i}`, city: "Los Angeles", tags: ["mealprep"],
        meal_cost_cents: 600, spectrum_score: 80, created_at: new Date(baseMs - i * 60_000).toISOString(),
      });
    }
    const seen = new Set<string>();
    let cursor: string | null = null;
    const counts: number[] = [];
    for (let page = 0; page < 4; page += 1) {
      const qs = cursor ? `limit=30&cursor=${encodeURIComponent(cursor)}` : "limit=30";
      const body = await (await feedRoute.GET(req(`${BASE_URL}/feed?${qs}`))).json();
      counts.push(body.items.length);
      for (const item of body.items as { id: string }[]) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      if (page < 3) {
        expect(String(body.nextCursor).length).toBeLessThanOrEqual(256);
        cursor = body.nextCursor as string;
      } else expect(body.nextCursor).toBeNull();
    }
    expect(counts).toEqual([30, 30, 30, 20]);
    expect(seen.size).toBe(110);

    for (const bad of ["not-a-cursor", "abc!@#", "a".repeat(300)]) {
      const res = await feedRoute.GET(req(`${BASE_URL}/feed?cursor=${encodeURIComponent(bad)}`));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_cursor");
    }
  });

  it("never deletes published media on post-insert hydration failure (WARN #5) and refreshes stale Flex Chips softly on GET /profile (WARN #12)", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const profAId = String(db.tables["social.profiles"][0].public_profile_id);
    const keepMedia = `${profAId}/committed-post.jpg`;
    db.storageFiles.set(keepMedia, photoFile());
    ctx.failNextSocialProfileSelect = true;

    const res = await postsRoute.POST(req(`${BASE_URL}/posts`, "POST", {
      kind: "photo", caption: "High protein berry oatmeal post", mediaPath: keepMedia,
      mimeType: "image/jpeg", previewFramesBase64: ["ZmFrZS1qcGc="], tribe: "sweet",
    }));
    expect(res.status).toBe(201);
    const kept = String(db.tables["social.posts"][0].media_path);
    expect(db.tables["social.posts"][0].status).toBe("published");
    expect(db.removedPaths).not.toContain(kept);
    expect([...db.storageFiles.keys()]).toEqual([kept]);

    db.tables["public.social_metric_consents"].push({ user_id: USER_1, metric: "active_streak", enabled: true, consent_version: 1 });
    db.tables["social.profile_badges"].push({
      public_profile_id: profAId, metric: "active_streak", label: "Active streak",
      display_value: "1-day active streak", window_label: "Current streak", as_of: "2026-12-10", consent_version: 1,
    });
    for (const [idx, day] of ["2026-12-10", "2026-12-11", "2026-12-12"].entries()) {
      db.tables["public.log_entries"].push({ id: `streak-${idx}`, user_id: USER_1, local_date: day, deleted_at: null });
    }
    const meJson = await (await profileRoute.GET(req(`${BASE_URL}/profile`))).json();
    expect(meJson.badges).toEqual(expect.arrayContaining([expect.objectContaining({ metric: "active_streak", displayValue: "3-day active streak", asOf: "2026-12-12" })]));
  });

  it("a chip switched off is never served, also when its badge is still stored or the switch cannot be read", async () => {
    await setupAdultUsers();
    const db = ctx.db!;
    const profAId = String(db.tables["social.profiles"][0].public_profile_id);
    const consent = { user_id: USER_1, metric: "active_streak", enabled: true, consent_version: 1 };
    db.tables["public.social_metric_consents"] = [consent];
    db.tables["social.profile_badges"] = [{ public_profile_id: profAId, metric: "active_streak", label: "Active streak", display_value: "1-day", window_label: "now", as_of: "2026-12-12", consent_version: 1 }];
    const served = async () => (await hydrateProfiles(db.client as never, [profAId], null)).get(profAId)?.badges.map((b) => b.metric);
    expect(await served()).toEqual(["active_streak"]);

    db.setOnQuery(({ key }) => (key === "public.social_metric_consents" ? { data: null, error: { message: "down" } } : undefined));
    try { expect(await served()).toEqual([]); } finally { db.setOnQuery(null); }

    consent.enabled = false;
    expect(await served()).toEqual([]);
    expect(db.tables["social.profile_badges"]).toHaveLength(1);
  });

  it("returns newest 100 comments/messages chronologically with ?before cursor and fetches per-conversation DM previews (WARN #9, NIT #1)", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
      await setupAdultUsers();
      const db = ctx.db!;
      const [profAId, profBId] = db.tables["social.profiles"].map((p) => String(p.public_profile_id));
      const postId = await postRecipe({ kind: "tip", caption: "High protein berry oats", tribe: "sweet" });
      const baseMs = Date.parse("2026-12-12T12:00:00.000Z");
      for (let i = 0; i < 105; i += 1) {
        db.tables["social.comments"].push({
          id: `c-${String(i).padStart(3, "0")}`, post_id: postId, author_profile_id: profBId,
          body: `Comment ${i}`, spectrum_score: 80, status: "published", created_at: new Date(baseMs + i * 1000).toISOString(),
        });
      }
      const commentsJson = await (await commentsRoute.GET(req(`${BASE_URL}/posts/${postId}/comments`), idParam(postId))).json();
      expect(commentsJson.items).toHaveLength(100);
      expect([commentsJson.items[0].id, commentsJson.items[99].id]).toEqual(["c-005", "c-104"]);
      const olderJson = await (await commentsRoute.GET(req(`${BASE_URL}/posts/${postId}/comments?before=${encodeURIComponent(commentsJson.items[0].createdAt)}`), idParam(postId))).json();
      expect(olderJson.items.map((c: { id: string }) => c.id)).toEqual(["c-000", "c-001", "c-002", "c-003", "c-004"]);

      const [convBusy, convQuiet, profCId] = ["44444444-4444-4444-8444-444444444441", "44444444-4444-4444-8444-444444444442", "33333333-3333-4333-8333-333333333339"];
      seedAccount(db, { userId: "30000000-0000-4000-8000-000000000003", profileId: profCId, handle: "quiet_chef", birthDate: "1991-01-01", tribe: "salty", city: "Seattle" });
      db.tables["social.conversations"].push({ id: convBusy, updated_at: "2026-12-12T15:00:00.000Z" }, { id: convQuiet, updated_at: "2026-12-12T11:00:00.000Z" });
      db.tables["social.conversation_members"].push(
        { conversation_id: convBusy, profile_id: profAId, last_read_at: null }, { conversation_id: convBusy, profile_id: profBId, last_read_at: null },
        { conversation_id: convQuiet, profile_id: profAId, last_read_at: null }, { conversation_id: convQuiet, profile_id: profCId, last_read_at: null },
      );
      for (let i = 0; i < 105; i += 1) {
        db.tables["social.messages"].push({
          id: `m-${String(i).padStart(3, "0")}`, conversation_id: convBusy, sender_profile_id: profBId,
          body: `Msg ${i}`, shared_post_id: null, spectrum_score: 85, created_at: new Date(baseMs + i * 1000).toISOString(),
        });
      }
      db.tables["social.messages"].push({
        id: "m-quiet-1", conversation_id: convQuiet, sender_profile_id: profCId,
        body: "Quiet thread preview", shared_post_id: null, spectrum_score: 88, created_at: "2026-12-12T11:00:00.000Z",
      });

      const convs = (await (await messagesRoute.GET(req(`${BASE_URL}/messages`))).json()).conversations;
      expect(convs).toHaveLength(2);
      expect(convs.find((c: { conversationId: string }) => c.conversationId === convBusy)?.lastMessage?.id).toBe("m-104");
      expect(convs.find((c: { conversationId: string }) => c.conversationId === convQuiet)?.lastMessage?.id).toBe("m-quiet-1");
      const msgs = (await (await messagesRoute.GET(req(`${BASE_URL}/messages?conversationId=${convBusy}`))).json()).messages;
      expect(msgs).toHaveLength(100);
      expect([msgs[0].id, msgs[99].id]).toEqual(["m-005", "m-104"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("moderates comments with parentTopic and supports DMs + circles", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
      await setupAdultUsers();
      const postId = await postRecipe({ kind: "tip", caption: "Protein oatmeal overnight tip with chia seeds", tribe: "sweet" });
      ctx.activeUser = USER_2;
      const badComment = await commentsRoute.POST(req(`${BASE_URL}/posts/${postId}/comments`, "POST", { body: "toxic_slur garbage" }), idParam(postId));
      expect(badComment.status).toBe(422);
      expect((await badComment.json()).message).toBe(JADAS_QUALITY_GATE_MESSAGE);
      expect(ctx.textModSpy).toHaveBeenCalledWith(expect.objectContaining({ kind: "comment", parentTopic: "Protein oatmeal overnight tip with chia seeds" }));

      expect((await commentsRoute.POST(req(`${BASE_URL}/posts/${postId}/comments`, "POST", { body: "Adding cinnamon and Greek yogurt makes that overnight oatmeal taste amazing!" }), idParam(postId))).status).toBe(201);
      expect((await (await commentsRoute.GET(req(`${BASE_URL}/posts/${postId}/comments`), idParam(postId))).json()).items).toHaveLength(1);

      const sweetProf = ctx.db!.tables["social.profiles"].find((p) => p.handle === "sweet_chef")!;
      seedDmPrefs(ctx.db!, String(sweetProf.public_profile_id));
      expect((await messagesRoute.POST(req(`${BASE_URL}/messages`, "POST", { recipientHandle: "sweet_chef", body: "free crypto spam message" }))).status).toBe(422);
      const goodDm = await messagesRoute.POST(req(`${BASE_URL}/messages`, "POST", { recipientHandle: "sweet_chef", body: "Loved your oatmeal tip — swapping notes for lunch!", sharedPostId: postId }));
      expect(goodDm.status).toBe(201);
      const convId = (await goodDm.json()).message.conversationId as string;

      ctx.activeUser = USER_1;
      const convsJson = await (await messagesRoute.GET(req(`${BASE_URL}/messages`))).json();
      expect(convsJson.conversations).toHaveLength(1);
      expect(convsJson.conversations[0].peer.handle).toBe("salty_grill");
      expect(JSON.stringify(convsJson)).not.toContain(USER_2);
      expect((await (await messagesRoute.GET(req(`${BASE_URL}/messages?conversationId=${convId}`))).json()).messages).toHaveLength(1);

      expect((await (await circlesRoute.POST(req(`${BASE_URL}/circles`, "POST", { circleId: "under-8-meals", join: true }))).json()).circle.joined).toBe(true);
      expect((await (await circlesRoute.POST(req(`${BASE_URL}/circles`, "POST", { circleId: "under-8-meals", join: false }))).json()).circle.joined).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
