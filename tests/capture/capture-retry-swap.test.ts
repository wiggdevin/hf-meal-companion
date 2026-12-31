import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inputHashFor } from "@/lib/ai/adapter";
import { capturePayload } from "@/lib/ai/gemini-payloads";
import { applyEdits, swapEdit } from "@/lib/capture-client";
import { adminClient, HAS_BRANCH, userClient } from "@/tests/helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood } from "@/tests/log/fixtures";

const profileReads = vi.hoisted(() => ({ n: 0, failOn: -1 }));
vi.mock("@/lib/server/policy-profile", async (orig) => {
  const base = await orig<typeof import("@/lib/server/policy-profile")>();
  return { ...base, async readVerdictProfile(client: SupabaseClient, userId: string) {
    profileReads.n += 1;
    if (profileReads.n === profileReads.failOn) {
      const { HttpError } = await import("@/lib/server/auth");
      throw new HttpError(503, "policy_failed", "simulated rules read failure after the model call");
    }
    return base.readVerdictProfile(client, userId);
  } };
});
const { proposeDraft } = await import("@/lib/server/capture");
const { applyLogEntry } = await import("@/lib/server/log");

const N = `cr${randomUUID().slice(0, 6)}`; const created: string[] = []; let admin: SupabaseClient;
const req = (text: string) => ({ method: "text" as const, localDate: "2026-12-08", tz: "UTC", slot: "meal-1", text });
const outcome = (p: Promise<unknown>) => p.then(() => "draft", (e: { status?: number; code?: string }) => `error ${e.status} ${e.code}`);
const noRoles = async () => new Map();
const oat = [{ label: "oat drink", grams: 240, qty: 1, unit: "cup", confidence: 0.8 }];
const makeUser = async () => {
  const email = `capture-retry-${randomUUID()}@example.test`; const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? Error("no user");
  created.push(data.user.id);
  return { client: await userClient({ id: data.user.id, email, password }), userId: data.user.id };
};
const ledgered = (userId: string, items: unknown[] = oat) => vi.fn(async (payload: { parts: never[]; media?: never }) => {
  const { error } = await admin.from("ai_calls").insert({ user_id: userId, purpose: "textToItems", provider: "google",
    model_id: "mock", sdk_version: "0", cost_estimate: 0, status: "ok", input_hash: inputHashFor(payload.parts, payload.media) });
  if (error) throw error; return { items, notes: [] };
});
const propose = (u: Awaited<ReturnType<typeof makeUser>>, input: ReturnType<typeof req> & { again?: string }, runCapture: unknown) =>
  proposeDraft(u.client, admin, u.userId, input, { runCapture: runCapture as never, adviseRoles: noRoles });

describe.skipIf(!HAS_BRANCH)("capture retry and swap grams (audit L4-1, L4-2)", () => {
  beforeAll(() => { admin = adminClient(); pointRequestClientAtBranch(); vi.stubEnv("CAPTURE_METHODS", "text"); });
  afterAll(async () => {
    await dropCatalogFoods(admin, `${N}-`);
    for (const id of created) await admin.from("ai_calls").delete().eq("user_id", id);
    for (const id of created) await admin.auth.admin.deleteUser(id);
  });
  it("L4-1: retries after failure, reuses ready draft, blocks post-save repeat, isolates users, and expires stale claims", async () => {
    const u = await makeUser(); const m1 = ledgered(u.userId); const i1 = req(`oat drink ${randomUUID()}`);
    profileReads.n = 0; profileReads.failOn = 2;
    expect(await outcome(propose(u, i1, m1))).toBe("error 503 policy_failed");
    profileReads.failOn = -1;
    expect([await outcome(propose(u, i1, m1)), m1.mock.calls.length]).toEqual(["draft", 2]);
    const u2 = await makeUser(); const m2 = ledgered(u2.userId); const i2 = req(`oat drink ${randomUUID()}`);
    const first = await propose(u2, i2, m2);
    expect([await propose(u2, i2, m2), m2.mock.calls.length]).toEqual([first, 1]);
    const u3 = await makeUser();
    const food = await seedCatalogFood(admin, u3.userId, { sourceId: `${N}-oat`, description: `${N} oat drink`,
      per100g: { energy_kcal: 45 } });
    const m3 = ledgered(u3.userId, [{ label: `${N} oat drink`, grams: 240, qty: 240, unit: "g", confidence: 0.8 }]);
    const i3 = req(`${N} oat drink ${randomUUID()}`); const draft = await propose(u3, i3, m3);
    const save = () => applyLogEntry(u3.client, u3.userId, { entry_id: randomUUID(), eaten_at: "2026-12-08T12:00:00.000Z",
      tz: "UTC", local_date: "2026-12-08", slot: "meal-1", method: "text", draft_id: draft.draftId,
      items: [{ id: randomUUID(), seq: 0, food_ref_id: food.foodRefId, qty: 240, unit: "g", grams: 240 }] }, { admin });
    const saved = await save(); expect(saved.status).toBe("ok");
    expect(await outcome(propose(u3, i3, m3))).toBe("error 409 duplicate_request");
    expect(await save()).toMatchObject({ status: "ok", replayed: true, entry_id: saved.status === "ok" ? saved.entry_id : "none" });
    expect((await admin.from("log_entries").select("id").eq("user_id", u3.userId).is("deleted_at", null)).data).toHaveLength(1);
    expect(m3).toHaveBeenCalledTimes(1);
    const a = await makeUser(); const b = await makeUser(); const shared = req(`oat drink ${randomUUID()}`);
    const mB = ledgered(b.userId, [{ ...oat[0], label: "canary drink", grams: 99 }]);
    const [dA, dB] = [await propose(a, shared, ledgered(a.userId)), await propose(b, shared, mB)];
    expect([mB.mock.calls.length, dB.draftId !== dA.draftId, dB.items.map((i) => i.label)]).toEqual([1, true, ["canary drink"]]);
    const u4 = await makeUser(); let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const led = ledgered(u4.userId); const slow = vi.fn(async (p: never) => { await gate; return led(p); });
    const i4 = req(`oat drink ${randomUUID()}`); const p1 = propose(u4, i4, slow);
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    const secondCall = vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(2), { timeout: 5_000 })
      .then(() => "a second model call", () => "never");
    const second = await Promise.race([outcome(propose(u4, i4, slow)), secondCall]); release();
    expect([await outcome(p1), second, slow.mock.calls.length]).toEqual(["draft", "error 409 duplicate_request", 1]);
    const u5 = await makeUser(); const m5 = ledgered(u5.userId); const i5 = req(`oat drink ${randomUUID()}`);
    const payload = capturePayload("textToItems", { text: i5.text, slot: i5.slot, localDate: i5.localDate });
    expect((await admin.from("capture_attempts").insert({ user_id: u5.userId, purpose: "textToItems",
      input_hash: inputHashFor(payload.parts, payload.media), claim_id: randomUUID(), state: "pending",
      updated_at: new Date(Date.now() - 120_000).toISOString() })).error).toBeNull();
    expect([await outcome(propose(u5, i5, m5)), m5.mock.calls.length]).toEqual(["draft", 1]);
  });
  it("the same words after a save: a new draft once the meal was removed, or when the person had it again", async () => {
    const u = await makeUser(), entryIds = [randomUUID(), randomUUID()];
    const food = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-tea`, description: `${N} oat tea`, per100g: { energy_kcal: 45 } });
    const model = ledgered(u.userId, [{ label: `${N} oat tea`, grams: 240, qty: 240, unit: "g", confidence: 0.8 }]);
    const input = req(`${N} oat tea ${randomUUID()}`);
    const save = async (draftId: string, entry_id: string) => {
      const saved = await applyLogEntry(u.client, u.userId, { entry_id, eaten_at: "2026-12-08T12:00:00.000Z",
        tz: "UTC", local_date: "2026-12-08", slot: "meal-1", method: "text", draft_id: draftId,
        items: [{ id: randomUUID(), seq: 0, food_ref_id: food.foodRefId, qty: 240, unit: "g", grams: 240 }] }, { admin });
      return saved.status === "ok" ? saved.entry_id : saved.status;
    };
    const first = await propose(u, input, model);
    expect(await save(first.draftId, entryIds[0])).toBe(entryIds[0]);
    await expect(propose(u, input, model)).rejects.toMatchObject({ status: 409, entryId: entryIds[0] });
    const second = await propose(u, { ...input, again: entryIds[0] }, model);
    expect([(await propose(u, { ...input, again: entryIds[0] }, model)).draftId, model.mock.calls.length]).toEqual([second.draftId, 2]);
    expect(await save(second.draftId, entryIds[1])).toBe(entryIds[1]);
    expect(await save(first.draftId, randomUUID())).toBe(entryIds[0]);
    await expect(propose(u, input, model)).rejects.toMatchObject({ entryId: entryIds[1] });
    // The first meal is still on the log at that time with that food, so it goes too.
    expect((await admin.from("log_entries").update({ deleted_at: new Date().toISOString() }).in("id", entryIds)).error).toBeNull();
    const third = await propose(u, input, model);
    expect([third.draftId === second.draftId, model.mock.calls.length]).toEqual([false, 3]);
  });
  it("L4-2: each alternative carries its own grams, and a swap uses them", async () => {
    const u = await makeUser();
    const raw = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-raw`, description: `${N} rice white long grain raw`,
      per100g: { energy_kcal: 365 }, portions: [{ description: "1 cup", gram_weight: 185, is_default: true, seq: 1 }] });
    const cooked = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-cooked`, description: `${N} rice white long grain cooked`,
      per100g: { energy_kcal: 130 }, portions: [{ description: "1 cup", gram_weight: 158, is_default: true, seq: 1 }] });
    const plain = await seedCatalogFood(admin, u.userId, { sourceId: `${N}-plain`,
      description: `${N} rice white long grain parboiled`, per100g: { energy_kcal: 200 } });
    const draft = await propose(u, req(`a cup of ${N} rice`), async () => ({
      items: [{ label: `${N} rice white long grain raw`, grams: 160, qty: 1, unit: "cup", confidence: 0.8 }], notes: [] }));
    const [item] = draft.items; expect(item.grams).toBe(185);
    const altOf = (rev: number) => item.alternatives.find((a) => a.catalogFoodRevisionId === rev)!;
    expect([altOf(raw.revisionId).grams, altOf(cooked.revisionId).grams, altOf(plain.revisionId).grams]).toEqual([185, 158, 160]);
    const swap = (alt: ReturnType<typeof altOf>) =>
      applyEdits(draft.items, { [item.seq]: swapEdit(applyEdits(draft.items, {})[0], alt) })[0];
    expect(swap(altOf(cooked.revisionId))).toMatchObject({ label: altOf(cooked.revisionId).label, grams: 158, qty: 158, unit: "g",
      portionId: null, catalogFoodRevisionId: cooked.revisionId });
    expect(swap(altOf(plain.revisionId))).toMatchObject({ grams: 160, qty: 160, unit: "g", portionId: null });
  });
});
