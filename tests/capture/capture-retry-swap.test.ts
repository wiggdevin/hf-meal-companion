/**
 * Audit 2026-12-08 L4-1 and L4-2, against the local database with a mocked model (no provider
 * call). Own random users and nonce-named catalog rows, so parallel lanes do not collide.
 *
 * L4-1: a capture that failed after the model answered must not lock the same input out for ten
 * minutes. A repeat of a capture that built its draft gets that same draft back with no second
 * model call, and a repeat while the first is still running pays nothing (review of PR #297).
 * Once that draft is saved, a repeat gets 409 again and a second save of it adds no entry.
 * L4-2: swapping to an alternative takes that food's own grams for the spoken amount, never the
 * top hit's.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, HAS_BRANCH, userClient } from "@/tests/helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood } from "@/tests/log/fixtures";
import { inputHashFor } from "@/lib/ai/adapter";
import { capturePayload } from "@/lib/ai/gemini-payloads";
import { applyEdits, swapEdit } from "@/lib/capture-client";

const profileReads = vi.hoisted(() => ({ n: 0, failOn: -1 }));
vi.mock("@/lib/server/catalog", async (original) => {
  const base = await original<typeof import("@/lib/server/catalog")>();
  return { ...base, async loadUserProfile(client: SupabaseClient) {
    profileReads.n += 1;
    if (profileReads.n === profileReads.failOn) {
      const { HttpError } = await import("@/lib/server/auth");
      throw new HttpError(503, "policy_failed", "simulated rules read failure after the model call");
    }
    return base.loadUserProfile(client);
  } };
});
const { proposeDraft } = await import("@/lib/server/capture");
const { applyLogEntry } = await import("@/lib/server/log");

const N = `cr${randomUUID().slice(0, 6)}`;
const created: string[] = [];
let admin: SupabaseClient;

async function makeUser(): Promise<{ client: SupabaseClient; userId: string }> {
  const email = `capture-retry-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? Error("no user");
  created.push(data.user.id);
  return { client: await userClient({ id: data.user.id, email, password }), userId: data.user.id };
}

/** Stands in for the real adapter: on success the call ledger writes an `ok` row for this input
 *  hash before runCapture resolves (lib/ai/call.ts awaits `record("ok", …)`). */
function ledgeredModel(userId: string, items: unknown[]) {
  return vi.fn(async (payload: { parts: never[]; media?: never }) => {
    const { error } = await admin.from("ai_calls").insert({ user_id: userId, purpose: "textToItems",
      provider: "google", model_id: "mock", sdk_version: "0", cost_estimate: 0, status: "ok",
      input_hash: inputHashFor(payload.parts, payload.media) });
    if (error) throw error;
    return { items, notes: [] };
  });
}

const req = (text: string) => ({ method: "text" as const, localDate: "2026-12-08", tz: "UTC",
  slot: "meal-1", text });
/** The hash proposeDraft computes for a text request (the same payload builder). */
const hashParts = (input: ReturnType<typeof req>) => {
  const payload = capturePayload("textToItems", { text: input.text, slot: input.slot, localDate: input.localDate });
  return [payload.parts, payload.media] as const;
};
const outcome = (p: Promise<unknown>) => p.then(() => "draft",
  (e: { status?: number; code?: string }) => `error ${e.status} ${e.code}`);

describe.skipIf(!HAS_BRANCH)("capture retry and swap grams (audit L4-1, L4-2)", () => {
  beforeAll(() => { admin = adminClient(); pointRequestClientAtBranch(); vi.stubEnv("CAPTURE_METHODS", "text"); });
  afterAll(async () => {
    await dropCatalogFoods(admin, `${N}-`);
    for (const id of created) await admin.from("ai_calls").delete().eq("user_id", id);
    for (const id of created) await admin.auth.admin.deleteUser(id);
  });

  it("L4-1: a failure after the model answered leaves the same input free to retry", async () => {
    const u = await makeUser();
    const runCapture = ledgeredModel(u.userId,
      [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }]);
    const deps = { runCapture: runCapture as never, adviseRoles: async () => new Map() };
    const input = req(`oat drink ${randomUUID()}`);
    profileReads.n = 0; profileReads.failOn = 2; // the rules re-read after the model call
    const first = await outcome(proposeDraft(u.client, admin, u.userId, input, deps));
    profileReads.failOn = -1;
    const retry = await outcome(proposeDraft(u.client, admin, u.userId, input, deps));
    expect(first).toBe("error 503 policy_failed");
    expect(retry).toBe("draft");
    expect(runCapture).toHaveBeenCalledTimes(2);
  });

  it("L4-1: a repeat after a built draft gets that same draft back, with no second model call", async () => {
    const u = await makeUser();
    const runCapture = ledgeredModel(u.userId,
      [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }]);
    const deps = { runCapture: runCapture as never, adviseRoles: async () => new Map() };
    const input = req(`oat drink ${randomUUID()}`);
    const first = await proposeDraft(u.client, admin, u.userId, input, deps);
    const repeat = await outcome(proposeDraft(u.client, admin, u.userId, input, deps)
      .then((draft) => { expect(draft).toEqual(first); }));
    expect(repeat).toBe("draft");
    expect(runCapture).toHaveBeenCalledTimes(1);
  });

  it("L4-1: once the draft is saved, a repeat gets 409 and a second save of it adds no entry", async () => {
    const u = await makeUser();
    const food = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-oat`,
      description: `${N} oat drink`, per100g: { energy_kcal: 45 } });
    const runCapture = ledgeredModel(u.userId,
      [{ label: `${N} oat drink`, grams: 240, qty: 240, unit: "g", confidence: 0.8 }]);
    const deps = { runCapture: runCapture as never, adviseRoles: async () => new Map() };
    const input = req(`${N} oat drink ${randomUUID()}`);
    const draft = await proposeDraft(u.client, admin, u.userId, input, deps);
    // Each tap of Save sends a fresh entry_id; only the draft_id is the same.
    const save = () => applyLogEntry(u.client, u.userId, { entry_id: randomUUID(),
      eaten_at: "2026-12-08T12:00:00.000Z", tz: "UTC", local_date: "2026-12-08", slot: "meal-1",
      method: "text", draft_id: draft.draftId, items: [{ id: randomUUID(), seq: 0,
        food_ref_id: food.foodRefId, qty: 240, unit: "g", grams: 240 }] }, { admin });
    const first = await save();
    expect(first.status).toBe("ok");
    expect(await outcome(proposeDraft(u.client, admin, u.userId, input, deps)))
      .toBe("error 409 duplicate_request");
    const second = await save();
    expect(second).toMatchObject({ status: "ok", replayed: true,
      entry_id: first.status === "ok" ? first.entry_id : "none" });
    const entries = await admin.from("log_entries").select("id").eq("user_id", u.userId)
      .is("deleted_at", null);
    expect(entries.data).toHaveLength(1);
    expect(runCapture).toHaveBeenCalledTimes(1);
  });

  it("L4-1: another account sending the same input gets its own model call, never the stored draft", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const input = req(`oat drink ${randomUUID()}`); // the same input hash for both accounts
    const modelA = ledgeredModel(a.userId, [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }]);
    const modelB = ledgeredModel(b.userId, [{ label: "canary drink", grams: 99, qty: 1, unit: "cup", confidence: 0.8 }]);
    const draftA = await proposeDraft(a.client, admin, a.userId, input,
      { runCapture: modelA as never, adviseRoles: async () => new Map() });
    const draftB = await proposeDraft(b.client, admin, b.userId, input,
      { runCapture: modelB as never, adviseRoles: async () => new Map() });
    expect(modelB).toHaveBeenCalledTimes(1);
    expect(draftB.draftId).not.toBe(draftA.draftId);
    expect(draftB.items.map((i) => i.label)).toEqual(["canary drink"]);
  });

  it("L4-1: a repeat while the first is still running gets 409 and pays nothing", async () => {
    const u = await makeUser();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const ledgered = ledgeredModel(u.userId,
      [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }]);
    const runCapture = vi.fn(async (payload: never) => { await gate; return ledgered(payload); });
    const deps = { runCapture: runCapture as never, adviseRoles: async () => new Map() };
    const input = req(`oat drink ${randomUUID()}`);
    const first = proposeDraft(u.client, admin, u.userId, input, deps);
    await vi.waitFor(() => expect(runCapture).toHaveBeenCalledTimes(1));
    // Before the fix the second call reached the model too, and waited on the same gate.
    const secondModelCall = vi.waitFor(() => expect(runCapture).toHaveBeenCalledTimes(2), { timeout: 5_000 })
      .then(() => "a second model call", () => "never");
    const second = await Promise.race([outcome(proposeDraft(u.client, admin, u.userId, input, deps)),
      secondModelCall]);
    release();
    expect(await outcome(first)).toBe("draft");
    expect(second).toBe("error 409 duplicate_request");
    expect(runCapture).toHaveBeenCalledTimes(1);
  });

  it("L4-1: a claim left by a stopped function frees the input once it is stale", async () => {
    const u = await makeUser();
    const runCapture = ledgeredModel(u.userId,
      [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }]);
    const input = req(`oat drink ${randomUUID()}`);
    const { error } = await admin.from("capture_attempts").insert({ user_id: u.userId, purpose: "textToItems",
      input_hash: inputHashFor(...hashParts(input)), claim_id: randomUUID(), state: "pending",
      updated_at: new Date(Date.now() - 120_000).toISOString() });
    expect(error).toBeNull();
    expect(await outcome(proposeDraft(u.client, admin, u.userId, input,
      { runCapture: runCapture as never, adviseRoles: async () => new Map() }))).toBe("draft");
    expect(runCapture).toHaveBeenCalledTimes(1);
  });

  it("L4-2: each alternative carries its own grams, and a swap uses them", async () => {
    const u = await makeUser();
    const raw = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-raw`,
      description: `${N} rice white long grain raw`, per100g: { energy_kcal: 365 },
      portions: [{ description: "1 cup", gram_weight: 185, is_default: true, seq: 1 }] });
    const cooked = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-cooked`,
      description: `${N} rice white long grain cooked`, per100g: { energy_kcal: 130 },
      portions: [{ description: "1 cup", gram_weight: 158, is_default: true, seq: 1 }] });
    const plain = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-plain`,
      description: `${N} rice white long grain parboiled`, per100g: { energy_kcal: 200 } });
    const runCapture = vi.fn(async () => ({ items: [{ label: `${N} rice white long grain raw`,
      grams: 160, qty: 1, unit: "cup", confidence: 0.8 }], notes: [] }));
    const draft = await proposeDraft(u.client, admin, u.userId, req(`a cup of ${N} rice`),
      { runCapture: runCapture as never, adviseRoles: async () => new Map() });
    const [item] = draft.items;
    expect(item.grams).toBe(185); // the top hit's own cup, as before
    const altOf = (revisionId: number) =>
      item.alternatives.find((a) => a.catalogFoodRevisionId === revisionId);
    expect(altOf(raw.revisionId)?.grams).toBe(185);
    const cookedAlt = altOf(cooked.revisionId);
    expect(cookedAlt?.grams).toBe(158);

    // The sheet's own swap patch, on the item as drafted.
    const swap = (alt: NonNullable<typeof cookedAlt>) => applyEdits(draft.items,
      { [item.seq]: swapEdit(applyEdits(draft.items, {})[0], alt) })[0];
    expect(swap(cookedAlt!)).toMatchObject({ label: cookedAlt!.label, grams: 158, qty: 158, unit: "g",
      portionId: null, catalogFoodRevisionId: cooked.revisionId });

    // No cup row on this food: the model's own grams, never the top hit's 185 g.
    const plainAlt = altOf(plain.revisionId);
    expect(plainAlt?.grams).toBe(160);
    expect(swap(plainAlt!)).toMatchObject({ grams: 160, qty: 160, unit: "g", portionId: null });
  });
});
