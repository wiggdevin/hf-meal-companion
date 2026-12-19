import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET as sweep } from "@/app/api/jobs/media-sweep/route";
import { proposeDraft } from "@/lib/server/capture";
import { applyLogEntry } from "@/lib/server/log";
import { adminClient, createTestUsers, ensureUser, HAS_BRANCH } from "@/tests/helpers/supabase";
import { pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, uuid } from "@/tests/log/fixtures";

const runCapture = vi.fn(async () => ({
  items: [{ label: "Egg, whole, raw", grams: 100, qty: 2, unit: "whole", confidence: 0.8 }], notes: [] }));

describe.skipIf(!HAS_BRANCH)("capture migrations and flow [needs branch]", () => {
  beforeAll(() => { pointRequestClientAtBranch(); vi.stubEnv("CAPTURE_METHODS", "text"); });
  it("enforces ai_calls statuses, ai_calls_today zone window, media_objects RLS, and bucket limits", async () => {
    const admin = adminClient(); const user = await ensureUser("a");
    await admin.from("ai_calls").delete().eq("user_id", user.id);
    const base = { user_id: user.id, purpose: "textToItems", provider: "google", model_id: "gemini-3.8-flash",
      sdk_version: "2.21.0", input_hash: "\\x00", cost_estimate: 0 };
    for (const s of ["ok", "schema_invalid", "provider_error", "timeout", "blocked", "error"]) {
      expect((await admin.from("ai_calls").insert({ ...base, status: s })).error, s).toBeNull();
    }
    expect((await admin.from("ai_calls").insert({ ...base, status: "weird" })).error?.code).toBe("23514");
    await admin.from("ai_calls").delete().eq("user_id", user.id);
    const now = new Date().toISOString();
    expect((await admin.from("ai_calls").insert([{ ...base, status: "ok", created_at: now },
      { ...base, status: "ok", created_at: now }, { ...base, status: "blocked", created_at: now },
      { ...base, status: "ok", created_at: "2020-01-01T00:00:00Z" }])).error).toBeNull();
    expect(await admin.rpc("ai_calls_today", { p_user_id: user.id, p_tz: "America/New_York" }))
      .toMatchObject({ error: null, data: 2 });
    await admin.from("ai_calls").delete().eq("user_id", user.id);
    const { a, b } = await createTestUsers();
    const path = `media/${a.userId}/11111111-1111-4111-8111-111111111111.jpg`;
    await admin.from("media_objects").delete().eq("path", path);
    expect((await a.client.from("media_objects").insert({ path, user_id: a.userId, kind: "image", bytes: 1234 })).error).toBeNull();
    expect((await a.client.from("media_objects").select("path").eq("path", path)).data).toHaveLength(1);
    expect((await b.client.from("media_objects").select("path").eq("path", path)).data).toEqual([]);
    expect((await b.client.from("media_objects").update({ bytes: 1 }).eq("path", path).select("path")).data ?? []).toEqual([]);
    const bucket = await admin.storage.getBucket("media");
    expect([bucket.error, bucket.data?.file_size_limit, bucket.data?.public]).toEqual([null, 8388608, false]);
    await admin.from("media_objects").delete().eq("path", path);
    expect((await a.client.from("media_objects").insert({
      path: `media/${a.userId}/22222222-2222-4222-8222-222222222222.bin`, user_id: a.userId, kind: "video", bytes: 1 }))
      .error?.code).toBe("23514");
  });
  it("runs propose-to-commit idempotently, ignores tampered macros, sweeps >24h media, and requires signed uploads", async () => {
    const { a, b, admin } = await createTestUsers();
    const egg = await seedCatalogFood(admin, a.userId, { sourceId: "egg-1", description: "Egg, whole, raw",
      per100g: { energy_kcal: 143, protein: 12.6, fat_total: 9.5 } });
    const count = async () => (await admin.from("log_entries").select("id", { count: "exact", head: true })
      .eq("user_id", a.userId)).count ?? 0;
    const before = await count();
    const draft = await proposeDraft(a.client, admin, a.userId,
      { method: "text", localDate: "2026-09-11", tz: "UTC", slot: "meal-1", text: "two eggs" }, { runCapture: runCapture as never });
    expect([draft.items.length, Boolean(draft.draftId), await count()]).toEqual([1, true, before]);
    const entryId = uuid(901);
    const req = { entry_id: entryId, eaten_at: "2026-09-11T12:00:00.000Z", tz: "UTC", local_date: "2026-09-11",
      slot: "meal-1", method: "text", items: [{ id: uuid(902), seq: 0, food_ref_id: egg.foodRefId, qty: 2, unit: "whole", grams: 100 }] };
    const first = await applyLogEntry(a.client, a.userId, req, { admin });
    expect(first.status).toBe("ok");
    expect(first.status === "ok" && first.items[0].snapshot.protein.amount).toBeCloseTo(12.6, 3);
    const again = await applyLogEntry(a.client, a.userId, req, { admin });
    expect(again.status === "ok" && again.rev).toBe(first.status === "ok" && first.rev);
    expect((await admin.from("log_items").select("id").eq("entry_id", entryId)).data).toHaveLength(1);
    const rice = await seedCatalogFood(admin, a.userId, { sourceId: "rice-1", description: "Rice, white, cooked",
      per100g: { energy_kcal: 130 } });
    const out = await applyLogEntry(a.client, a.userId, { entry_id: uuid(903), eaten_at: "2026-09-11T12:00:00.000Z",
      tz: "UTC", local_date: "2026-09-11", slot: "meal-2", method: "text",
      items: [{ id: uuid(904), seq: 0, food_ref_id: rice.foodRefId, qty: 1, unit: "cup", grams: 100,
        snapshot: { energy_kcal: { amount: 1 } } }] }, { admin });
    expect(out.status === "ok" && out.items[0].snapshot.energy_kcal.amount).toBe(130);
    vi.stubEnv("CRON_SECRET", "s3cret");
    const old = `media/${a.userId}/${uuid(905)}.jpg`; const fresh = `media/${a.userId}/${uuid(906)}.jpg`;
    const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    await admin.from("media_objects").delete().in("path", [old, fresh]);
    await admin.from("media_objects").insert([
      { path: old, user_id: a.userId, kind: "image", bytes: 1, created_at: ago(25) },
      { path: fresh, user_id: a.userId, kind: "image", bytes: 1, created_at: ago(23) }]);
    const sweepRes = await sweep(new Request("https://a.test/api/jobs/media-sweep", { headers: { authorization: "Bearer s3cret" } }));
    expect(sweepRes.status).toBe(200);
    const byPath = new Map(((await admin.from("media_objects").select("path, deleted_at").in("path", [old, fresh])).data ?? [])
      .map((r) => [r.path as string, r.deleted_at]));
    expect(byPath.get(old)).not.toBeNull(); expect(byPath.get(fresh)).toBeNull();
    await admin.from("media_objects").delete().in("path", [old, fresh]);
    const seenPath = `media/${a.userId}/${uuid(907)}.jpg`;
    await admin.from("media_objects").delete().eq("path", seenPath);
    await admin.from("media_objects").insert({ path: seenPath, user_id: a.userId, kind: "image", bytes: 1 });
    expect((await b.client.from("media_objects").select("path").eq("path", seenPath)).data).toEqual([]);
    expect((await sessionCookieFor(b.client)).length).toBeGreaterThan(0);
    await admin.from("media_objects").delete().eq("path", seenPath);
    const bytes = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
    const fKey = `${a.userId}/${uuid(908)}.jpg`; const oKey = `${a.userId}/${uuid(909)}.jpg`;
    expect((await b.client.storage.from("media").upload(fKey, bytes)).error).not.toBeNull();
    expect((await a.client.storage.from("media").upload(oKey, bytes)).error).not.toBeNull();
    const signed = await admin.storage.from("media").createSignedUploadUrl(oKey);
    expect(signed.error).toBeNull();
    expect((await a.client.storage.from("media").uploadToSignedUrl(oKey, signed.data!.token, bytes)).error).toBeNull();
    await admin.storage.from("media").remove([fKey, oKey]);
    await admin.from("media_objects").delete().in("path", [`media/${fKey}`, `media/${oKey}`]);
  });
});
