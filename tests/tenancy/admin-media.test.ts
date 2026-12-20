/** Spec 3.5 media and capture routes: A never reaches the model with B's media or shares B's spend. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, userClient, type TestUser } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { syntheticJpeg } from "../helpers/synthetic-images";
import { purge } from "./seed";
import { assertLocalTargets } from "./target-guard";
import { authReq, mustInsert, snapB } from "./_admin-canary-helpers";

const modelCalls: { userId: string; purpose: string; text: string }[] = [];
const riceItems = () => ({ items: [{ label: "rice", grams: 100, qty: 1, unit: "g", confidence: 0.9 }], notes: [] });
vi.mock("@/lib/ai/adapter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/adapter")>()),
  generateStructured: vi.fn(async ({ userId, payload }: {
    userId: string; payload: { purpose: string; parts: readonly { text?: string }[] };
  }) => {
    modelCalls.push({ userId, purpose: payload.purpose, text: payload.parts.map((p) => p.text ?? "").join("\n") });
    if (payload.purpose === "coach-transcribe") return { text: "two eggs" };
    return /ToItems$/.test(payload.purpose) ? riceItems() : { kind: "final", text: "Noted.", suggestions: [] };
  }),
}));
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  generateOpenRouter: vi.fn(async ({ userId, payload }: { userId: string; payload: { purpose: string; text: string } }) => {
    const purpose = payload.purpose.replace(/-openrouter$/, "");
    modelCalls.push({ userId, purpose, text: payload.text });
    if (purpose === "photoToIdeas") return { kind: "ingredients", title: null, ingredients: ["rice"] };
    if (purpose === "documentToPlan") return { kind: "other", title: null, days: [], ingredients: [], menu: [] };
    if (/ToItems$/.test(purpose)) return riceItems();
    if (purpose === "labelToNutrients") {
      const { NUTRIENT_CODES } = await import("@/lib/nutrients/codes");
      return { labelReadable: true, name: "Rice", servingGrams: 100, per100g: Object.fromEntries(NUTRIENT_CODES.map((c) => [c, null])) };
    }
    throw new Error(`admin-media mock: no OpenRouter shape for ${payload.purpose}`);
  }),
}));
vi.stubEnv("OPENROUTER_API_KEY", "test-key");
vi.stubEnv("OPENROUTER_ATTESTED", "1");

const { POST: signPOST } = await import("@/app/api/media/sign/route");
const { POST: transcribePOST } = await import("@/app/api/coach/transcribe/route");
const { POST: proposePOST } = await import("@/app/api/log/propose/route");
const { POST: coachPOST } = await import("@/app/api/coach/route");
const { POST: inspirePOST } = await import("@/app/api/plan/inspire/route");
const { POST: documentPOST } = await import("@/app/api/plan/document/route");
const { POST: pantryPhotoPOST } = await import("@/app/api/pantry/photo/route");
const { POST: pantryPhotoConfirmPOST } = await import("@/app/api/pantry/photo/confirm/route");
const { resetRateLimits } = await import("@/lib/server/ratelimit");

const db = () => adminClient();
const CANARY = `canary-${crypto.randomUUID()}`;
const B_AI_CALLS = 3;
const JPEG: Uint8Array<ArrayBuffer> = new Uint8Array(syntheticJpeg());
const req = (path: string, cookie: string, body: unknown) =>
  authReq({ cookie }, path, { method: "POST", body, headers: { "x-forwarded-for": "10.0.0.3" } });

async function mediaOf(owner: string, ext: "jpg" | "m4a"): Promise<string> {
  const key = `${owner}/${crypto.randomUUID()}.${ext}`;
  const contentType = ext === "jpg" ? "image/jpeg" : "audio/mp4";
  const up = await db().storage.from("media").upload(key, new Blob([JPEG], { type: contentType }), { contentType });
  if (up.error) throw new Error(`upload: ${up.error.message}`);
  await mustInsert("media_objects", {
    path: `media/${key}`, user_id: owner, kind: ext === "jpg" ? "image" : "audio", bytes: JPEG.length,
  });
  return `media/${key}`;
}

describe.skipIf(!HAS_BRANCH || !HAS_DB)("media and capture routes answer only for their caller", () => {
  let a: TestUser;
  let b: TestUser;
  let [aCookie, bCookie, bPhoto, bAudio] = ["", "", "", ""];
  const keepB = (fn: () => Promise<void>) => snapB(b.id, fn);

  beforeAll(async () => {
    assertLocalTargets();
    pointRequestClientAtBranch();
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    vi.stubEnv("RECIPE_PLANNING_USER_IDS", `${a.id},${b.id}`);
    await purge([a.id, b.id]);
    const clients: SupabaseClient[] = await Promise.all([userClient(a), userClient(b)]);
    [aCookie, bCookie] = await Promise.all(clients.map((c) => sessionCookieFor(c)));
    [bPhoto, bAudio] = await Promise.all([mediaOf(b.id, "jpg"), mediaOf(b.id, "m4a")]);
    for (let i = 0; i < B_AI_CALLS; i += 1) {
      await mustInsert("ai_calls", {
        user_id: b.id, purpose: "textToItems", provider: "test", model_id: CANARY, sdk_version: "1", status: "ok",
      });
    }
  });
  beforeEach(() => {
    modelCalls.length = 0;
    resetRateLimits();
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo");
  });
  afterAll(async () => { vi.unstubAllEnvs(); await purge([a.id, b.id]); });

  it("media sign: A's upload is recorded under A's folder and user id only", () => keepB(async () => {
    const res = await signPOST(req("/api/media/sign", aCookie, { kind: "image", contentType: "image/jpeg", bytes: 1000 }));
    expect(res.status).toBe(200);
    const { path } = await res.json() as { path: string };
    expect(path.startsWith(`media/${a.id}/`)).toBe(true);
    const row = await db().from("media_objects").select("user_id").eq("path", path).single();
    expect(row.error).toBeNull();
    expect(row.data?.user_id).toBe(a.id);
  }));

  it("log propose: A cannot propose from B's photo, and B's AI usage never counts for A", async () => {
    const body = (extra: Record<string, unknown>) => ({ localDate: "2020-06-06", tz: "UTC", ...extra });
    const forB = await proposePOST(req("/api/log/propose", bCookie, body({ method: "text", text: "rice" })));
    expect(forB.status).toBe(200);
    expect(((await forB.json()) as { spend: { usedToday: number } }).spend.usedToday).toBeGreaterThanOrEqual(B_AI_CALLS);
    await keepB(async () => {
      modelCalls.length = 0;
      expect((await proposePOST(req("/api/log/propose", aCookie, body({ method: "photo", mediaPath: bPhoto })))).status).toBe(403);
      expect(modelCalls).toEqual([]);
      const own = await proposePOST(req("/api/log/propose", aCookie, body({ method: "text", text: "rice" })));
      expect(own.status).toBe(200);
      const ownBody = await own.text();
      expect(ownBody).not.toContain(CANARY);
      expect((JSON.parse(ownBody) as { spend: { usedToday: number } }).spend.usedToday).toBe(0);
      expect(modelCalls.map((c) => c.userId)).toEqual([a.id]);
    });
  });

  it.each([
    ["transcribe: A cannot transcribe B's audio", "/api/coach/transcribe", transcribePOST,
      () => ({ path: bAudio }), false],
    ["plan inspire: A cannot read B's photo", "/api/plan/inspire", inspirePOST,
      () => ({ kind: "photo", mediaPath: bPhoto, localDate: "2020-06-06" }), true],
    ["plan document: A cannot read B's photo as a document", "/api/plan/document", documentPOST,
      () => ({ kind: "image", mediaPath: bPhoto, localDate: "2020-06-06", slot: "meal-2", slotTime: "12:30" }), true],
    ["pantry photo: A cannot draft from B's photo", "/api/pantry/photo", pantryPhotoPOST,
      () => ({ mediaPath: bPhoto }), true],
  ] as const)("%s; the model is never called for it", async (_name, path, handler, mkBody, expect200) => {
    const body = mkBody();
    const forB = await handler(req(path, bCookie, body));
    if (expect200) expect(forB.status).toBe(200);
    else expect(forB.status).not.toBe(403);
    modelCalls.length = 0;
    await keepB(async () => {
      const forA = await handler(req(path, aCookie, body));
      expect(forA.status).toBe(403);
      expect(await forA.text()).not.toContain(CANARY);
      expect(modelCalls).toEqual([]);
    });
  });

  it("pantry photo confirm: A's confirmed items never create or touch B's pantry rows", async () => {
    const bItem = `canary-pantry-${CANARY}`;
    const forB = await pantryPhotoConfirmPOST(req("/api/pantry/photo/confirm", bCookie, {
      requestId: crypto.randomUUID(), items: [{ name: bItem, grams: null }],
    }));
    expect(forB.status).toBe(200);
    expect(((await forB.json()) as { items: { name: string }[] }).items.map((i) => i.name)).toEqual([bItem]);
    await keepB(async () => {
      const forA = await pantryPhotoConfirmPOST(req("/api/pantry/photo/confirm", aCookie, {
        requestId: crypto.randomUUID(), items: [{ name: "canary-pantry-a-own", grams: 200 }],
      }));
      expect(forA.status).toBe(200);
      const aBody = await forA.text();
      expect(aBody).not.toContain(bItem);
      expect(JSON.parse(aBody).items.map((i: { name: string }) => i.name)).toEqual(["canary-pantry-a-own"]);
    });
  });

  it("coach attachment: A cannot attach B's photo to her turn", () => keepB(async () => {
    modelCalls.length = 0;
    const res = await coachPOST(req("/api/coach", aCookie, {
      threadId: null, messageId: crypto.randomUUID(), text: "log this",
      attachment: { kind: "capture", v: 1, method: "photo", mediaPath: bPhoto, localDate: "2020-06-06" },
    }));
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(CANARY);
    expect(modelCalls.filter((c) => c.userId === a.id && /ToItems$/.test(c.purpose))).toEqual([]);
  }));
});
