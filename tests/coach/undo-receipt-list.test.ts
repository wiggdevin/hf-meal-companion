/**
 * Undo list read side for receipts (coach-undo-receipt.md §6.4–6.5) and refusal codes (§4.5).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIST_LIMIT, listUndos, performUndo, recordUndo } from "@/lib/server/coach-undo";
import { makeFakeSupabase, routeParams, uuid, type Db, type Row } from "./_w4c3_undo_thread_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/capabilities", async (orig) => ({ ...(await orig<typeof import("@/lib/capabilities")>()), coachEnabled: () => true }));

const listed: Record<string, string[]> = {};
let evidenceDown = false;
vi.mock("@/lib/server/catalog", () => ({ searchFoods: async (_c: unknown, { q }: { q: string }) =>
  ({ hits: q === "Stew of the house" ? [] : [{ catalogFoodId: q, description: q }] }) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async (_u: string, items: { foodRefId: string }[]) => evidenceDown
    ? { status: "unavailable", byIdentity: {}, preferenceFlags: [] }
    : { status: "ready", preferenceFlags: [], byIdentity: Object.fromEntries(items.map(({ foodRefId: f }) =>
      [`ref:${f}`, { allergenTags: listed[f] ?? [], checkedAllergens: [], ingredientsText: null,
        allergenEvidence: f === "Mystery bar" ? {} : { peanut: { level: "not_listed", labelComplete: true } },
        foodName: f, foodBrand: null, packaged: false, policyCategories: [], facets: {}, noCook: null,
        onEatsList: false, onAvoidList: false, role: null }])) },
}));

const { requireUser } = await import("@/lib/server/auth");
const { GET: listRoute } = await import("@/app/api/coach/undo/route");
const { POST: undoRoute } = await import("@/app/api/coach/undo/[id]/route");
const [A, MESSAGE, NOW] = ["aaaaaaaa-0000-4000-8000-00000000000a", "3f1b1a2c-0000-4000-8000-000000000011",
  new Date("2026-10-05T12:00:00.000Z")] as const;
const undoRow = (n: number, over: Row = {}): Row => ({
  id: uuid(n), user_id: A, thread_id: null, message_id: null, action_id: `act-${n}`, kind: "log_meal", inverse: {},
  expected_rev: null, created_at: `2026-10-05T10:00:00.${String(n % 1000).padStart(3, "0")}Z`,
  undone_at: null, expires_at: "2026-10-12T10:00:00.000Z", record_mode: "receipt_v1", source_check: "match", ...over,
});
const receiptRow = (n: number): Row => ({
  id: uuid(100_000 + n), user_id: A, action_id: `act-${n}`, kind: "log_meal",
  source: { messageId: MESSAGE, cardIndex: 0 }, source_check: "match",
  applied: { entryId: uuid(200_000 + n), date: "2026-10-05", slot: "snack", eatenAt: "2026-10-05T10:00:00Z",
    rev: 1, title: null, items: [{ itemId: uuid(300_000 + n), foodRefId: uuid(9), name: "Eggs", grams: 100 }] },
});

let db: Db; let reads: string[]; let failing: Set<string>; let rpc: ReturnType<typeof vi.fn>; let client: never;
beforeEach(() => {
  db = { coach_action_undos: [], coach_action_receipts: [], coach_messages: [] };
  reads = []; failing = new Set();
  rpc = vi.fn(async () => ({ data: { status: "undone", undone_at: NOW.toISOString() }, error: null }));
  client = makeFakeSupabase(db, { uid: A, reads, failing, rpc: rpc as never });
  vi.mocked(requireUser).mockResolvedValue({ userId: A, client } as never);
});
const postUndo = (id: string, body: object = {}) => undoRoute(
  new Request(`http://local/api/coach/undo/${id}`, { method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json" } }), routeParams(id));

describe("receipt read & refusals", () => {
  it("R1-5/U1: pages 500 receipts across 4 chunks, fails whole on error, handles missing/legacy/pre-receipt", async () => {
    for (let n = 0; n < LIST_LIMIT; n += 1) { db.coach_action_undos.push(undoRow(n)); db.coach_action_receipts.push(receiptRow(n)); }
    const page = await listUndos(client, A, {}, NOW);
    expect([page.undos.length, page.undos.every((u) => u.card.type === "receipt" && u.card.complete && u.serverUndoable)])
      .toEqual([LIST_LIMIT, true]);
    expect(page.undos.find((u) => u.actionId === "act-7")?.target).toEqual({ date: "2026-10-05", entryId: uuid(200_007) });
    expect(reads.filter((t) => t === "coach_action_receipts")).toHaveLength(4);
    failing.add("coach_action_receipts");
    const errRes = await listRoute(new Request("http://local/api/coach/undo"));
    expect([errRes.status, await errRes.json()]).toEqual([500, expect.objectContaining({ error: "undo_store_failed" })]);
    failing.clear();
    db.coach_action_receipts = []; db.coach_action_undos = [undoRow(1)];
    const [missing] = (await listUndos(client, A, {}, NOW)).undos;
    expect([missing.card.type === "receipt" && missing.card.complete, missing.serverUndoable, missing.target])
      .toEqual([false, false, undefined]);
    db.coach_action_undos = [undoRow(1, { kind: "set_slot_meal", record_mode: "legacy", source_check: null,
      message_id: MESSAGE, inverse: { kind: "set_slot_meal", date: "2026-10-05", slot: "meal-3" } })];
    db.coach_messages.push({ id: MESSAGE, user_id: A, tool_calls: { composed: [
      { wish: "eggs", slot: "meal-3", items: [{ foodRefId: "egg", grams: 100 }] },
      { wish: "eggs", slot: "meal-2", pendingSlots: [{ slot: "meal-3" }], items: [{ foodRefId: "egg", grams: 100 }] }] } });
    reads.length = 0;
    const legacy = await listUndos(client, A, {}, NOW);
    expect([legacy.undos.length, legacy.undos[0]]).toEqual([1, expect.objectContaining({ serverUndoable: false,
      card: { type: "generic", kind: "set_slot_meal", title: "Coach change" } })]);
    expect([reads.includes("coach_messages"), reads.includes("coach_action_receipts")]).toEqual([false, false]);
    const pre = undoRow(1, { kind: "log_water", inverse: { kind: "log_water", date: "2026-10-05", cups: 2, after: 6, afterRev: 2 } });
    delete pre.record_mode; delete pre.source_check; db.coach_action_undos = [pre];
    expect((await listUndos(client, A, {}, NOW)).undos[0]).toMatchObject({ card: { type: "generic" }, serverUndoable: true });
  });
  it("R2-1: blocks local/undone marks on receipt records and returns card + target on server Undo", async () => {
    db.coach_action_undos.push(undoRow(1)); db.coach_action_receipts.push(receiptRow(1));
    const localRes = await postUndo(uuid(1), { local: true });
    expect([localRes.status, ((await localRes.json()) as Row).error]).toEqual([409, "undo_receipt_record"]);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: null, error: { message: "undo_receipt_record", code: "P0001" } });
    await expect(recordUndo(client, A, { actionId: "act-1", kind: "log_meal", token: { kind: "log_meal" }, undone: true }))
      .rejects.toMatchObject({ status: 409, code: "undo_receipt_record" });
    expect(await performUndo(client, A, uuid(1), {}, NOW)).toMatchObject({ undoneAt: NOW.toISOString(),
      serverUndoable: false, card: { type: "receipt", complete: true }, target: { date: "2026-10-05", entryId: uuid(200_001) } });
  });
  it.each([["undo_receipt_mismatch", 409], ["undo_receipt_inconsistent", 422], ["undo_source_mismatch", 422],
    ["undo_conflict", 409], ["undo_not_synced", 409],
  ])("passes %s as %i", async (code, status) => {
    db.coach_action_undos.push(undoRow(1, { source_check: "mismatch" }));
    rpc.mockResolvedValueOnce({ data: null, error: { message: code, code: "P0001" } });
    const res = await postUndo(uuid(1));
    expect([res.status, ((await res.json()) as Row).error]).toEqual([status, code]);
    expect(rpc).toHaveBeenCalledWith("perform_coach_undo", { p_undo_id: uuid(1), p_local: false });
  });
});
describe("Avoid & hard rules guard on Undo (JG-002)", () => {
  const ln = (name: string, qty = 50) => ({ name, qty, unit: "g" });
  const [rice, egg] = [ln("Rice, white, cooked"), ln("Egg, boiled")];
  const shows = (...components: Row[]) => ({ baseMealId: null, components });
  const cleared = { baseMealId: null, components: [], cleared: true };
  const ruleErr = (n: string) => `${n} goes against your food rules now, so Undo left that meal alone.`;
  const uncheckErr = (n: string) => `I can’t check ${n} against your food rules, so Undo left that meal alone.`;
  const swap = (n: number, before: unknown, after: unknown) => {
    db.coach_action_undos.push(undoRow(n, { kind: "set_slot_meal" }));
    db.coach_action_receipts.push({ ...receiptRow(n), kind: "set_slot_meal",
      applied: { date: "2026-10-05", slot: "meal-1", before, after } });
    return uuid(n);
  };
  const skip = (n: number, kind: string, previous: unknown, applied: unknown) => {
    db.coach_action_undos.push(undoRow(n, { kind, record_mode: "legacy", expires_at: "2999-01-01T00:00:00Z",
      inverse: { date: "2026-10-05", slot: "meal-1", previous, applied } }));
    return uuid(n);
  };
  const undo = async (id: string) => {
    const res = await postUndo(id);
    return [res.status, res.status === 200 ? "undone" : (await res.json() as Row).message];
  };
  const allergic = () => { db.constraint_profiles = [{ user_id: A, rev: 1, avoid_allergens: ["peanut"],
    banned_categories: [], avoid_food_ref_ids: [], custom_rules: [], conditions: [], notes: null }]; };
  beforeEach(() => {
    db.food_membership_revisions = [{ user_id: A, name_norm: "rice, white, cooked", status: "avoid" }];
    listed["Crunchy bar"] = ["peanut"]; evidenceDown = false;
    db.food_refs = ["Crunchy bar", "Mystery bar", "Brown rice", "Peanut butter", "Green bowl"]
      .map((name) => ({ user_id: A, id: name, kind: "catalog", catalog_food_id: name }));
  });
  it.each<[string, () => string]>([
    ["swap", () => swap(1, shows(rice, egg), shows(egg))], ["skip", () => skip(2, "skip_slot", shows(rice), cleared)],
    ["restore", () => skip(3, "restore_slot", shows(rice), shows(egg))],
    ["larger", () => swap(9, shows({ ...rice, qty: 200 }), shows(rice))],
    ["duplicate", () => swap(10, shows(rice, rice), shows(rice))],
  ])("refuses avoided %s", async (_n, make) => {
    const res = await postUndo(make());
    expect([res.status, await res.json()]).toEqual([409, expect.objectContaining({ error: "undo_avoid",
      message: "Rice, white, cooked is on your Avoid list now, so Undo left that meal alone." })]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each<[string, () => string]>([
    ["remove", () => swap(4, shows(egg), shows(rice))], ["unchanged", () => swap(5, shows(rice, egg), shows(rice))],
    ["smaller", () => swap(11, shows({ ...rice, qty: 20 }), shows(rice))],
    ["re-skip", () => skip(6, "restore_slot", cleared, shows(rice))],
    ["follow plan", () => skip(7, "skip_slot", null, cleared)],
  ])("allows %s", async (_n, make) => {
    expect((await postUndo(make())).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("perform_coach_undo", expect.anything());
  });
  it("refuses unread Avoid list (500)", async () => {
    failing.add("user_food_prefs"); const res = await postUndo(swap(8, shows(rice), shows(egg)));
    expect([res.status, ((await res.json()) as Row).error]).toEqual([500, "undo_store_failed"]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each<[string, () => string, string]>([
    ["evidence", () => skip(20, "skip_slot", shows(ln("Crunchy bar")), cleared), ruleErr("Crunchy bar")],
    ["words", () => swap(21, shows(ln("Peanut butter")), shows(egg)), ruleErr("Peanut butter")],
    ["user food", () => {
      db.user_foods = [{ user_id: A, id: "mine", name: "brown rice", deleted_at: null }];
      db.food_refs.push({ user_id: A, id: "Crunchy bar", kind: "user", user_food_id: "mine" });
      return swap(29, shows(ln("Brown rice")), shows(egg));
    }, ruleErr("Brown rice")],
    ["larger amount", () => swap(22, shows(ln("Crunchy bar", 90)), shows(ln("Crunchy bar"))), ruleErr("Crunchy bar")],
    ["empty evidence", () => swap(23, shows(ln("Mystery bar")), shows(egg)), uncheckErr("Mystery bar")],
    ["unknown name", () => swap(24, shows(ln("Stew of the house")), shows(egg)), uncheckErr("Stew of the house")],
    ["recipe", () => swap(25, { ...shows(ln("Green bowl")), baseMealId: "recipe:r1" }, shows(egg)), uncheckErr("Green bowl")],
  ])("blocks rule-violating or uncheckable food (%s)", async (_n, make, msg) => {
    allergic(); expect(await undo(make())).toEqual([409, msg]); expect(rpc).not.toHaveBeenCalled();
  });
  it("allows cleared foods or accounts with no rules", async () => {
    expect(await undo(swap(26, shows(ln("Crunchy bar")), shows(egg)))).toEqual([200, "undone"]);
    expect(await undo(swap(30, shows(ln("Stew of the house")), shows(egg)))).toEqual([200, "undone"]);
    allergic(); expect(await undo(swap(27, shows(ln("Brown rice")), shows(egg)))).toEqual([200, "undone"]);
  });
  it.each([["rules", () => failing.add("constraint_profiles")], ["evidence", () => { evidenceDown = true; }],
    ["user_foods", () => failing.add("user_foods")], ["food_refs", () => failing.add("food_refs")],
  ])("fails 500 when %s cannot be read", async (_n, fail) => {
    allergic(); fail();
    expect(await undo(swap(28, shows(ln("Brown rice")), shows(egg))))
      .toEqual([500, "Could not check your food rules. Try again."]);
    expect(rpc).not.toHaveBeenCalled();
  });
});
