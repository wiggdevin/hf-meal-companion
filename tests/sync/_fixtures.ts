import type { ChangeRow, Entity, OpResult, OpsResponse, SyncOp } from "@/lib/sync/types";
import type { LoggedFood } from "@/lib/types";

export const [USER_A, USER_B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
export const DAY = "2026-10-09";
export const EMPTY_FOODS = { foods: [], prefs: [], refs: [] };
export const EMPTY_PLAN_DAY = (local_date = DAY) => ({
  local_date, day_type_override: null, floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {}, eaten_slots: {},
});
export type OwnedOp = SyncOp & { user_id?: string };

export const waterOp = (date = "2026-09-12", cups = 1, over: Partial<SyncOp> = {}): SyncOp => ({
  op_id: crypto.randomUUID(), entity: "water_log", entity_id: date, kind: "update", base_rev: 1,
  payload: { local_date: date, cups }, client_ts: "2026-10-11T08:00:00.000Z", ...over,
});
export const ownedWaterOp = (userId?: string, date = "2026-09-11", cups = 4, over: Partial<OwnedOp> = {}): OwnedOp => ({
  ...(userId === undefined ? {} : { user_id: userId }),
  ...waterOp(date, cups, { client_ts: "2026-09-11T10:00:00.000Z", ...over }),
});
export const entryRow = (id: string, over: Record<string, unknown> = {}) => ({
  id, local_date: "2026-09-11", tz: "America/New_York", slot: "meal-1", method: "plan",
  eaten_at: "2026-09-11T16:00:00.000Z", note: null, items: [], ...over,
});
export const entryOp = (id: string, over: Partial<SyncOp> = {}): SyncOp => ({
  op_id: crypto.randomUUID(), entity: "log_entries", entity_id: id, kind: "create",
  base_rev: null, payload: entryRow(id), client_ts: new Date().toISOString(), ...over,
});
export function logNoteFixture(entryId = "aaaaaaaa-1111-4111-8111-111111111111", day = DAY, grams = 150) {
  const item = { id: "bbbbbbbb-2222-4222-8222-222222222222", entry_id: entryId, seq: 1,
    food_ref_id: "cccccccc-3333-4333-8333-333333333333", qty: 1, unit: "g", grams, snapshot: {} };
  const at = `${day}T17:00:00.000Z`;
  const entry = { id: entryId, local_date: day, tz: "UTC", slot: "meal-2", method: "search", eaten_at: at, note: null, items: [item] };
  const card: LoggedFood = { id: entryId, foodId: "rice", name: "Rice", portionLabel: `${grams} g`, qty: 1, grams,
    macros: { kcal: 195, protein: 4, carbs: 42, fat: 0.4 }, at };
  return { entryId, item, entry, card };
}
export const waterChange = (seq: number, date = "2026-09-11", cups = seq, over: Partial<ChangeRow> = {}): ChangeRow => ({
  seq, entity: "water_log", entity_key: date, rev: seq, op: "update",
  at: "2026-10-10T08:00:00.000Z", current: { local_date: date, cups, rev: 1 }, ...over,
});
export const planChange = (seq: number, date: string, rev: number, note: string): ChangeRow => ({
  seq, rev, entity: "plan_days", entity_key: date, op: "update", at: "2026-10-01T12:00:00Z",
  current: { ...EMPTY_PLAN_DAY(date), rev, slot_notes: { "meal-1": note }, updated_at: "2026-10-01T12:00:00Z" },
});
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const opsRes = (results: OpResult[], build?: string, serverTime = "2026-10-11T00:00:00.000Z"): OpsResponse =>
  ({ results, server_time: serverTime, ...(build ? { server_build: build } : {}) });
export const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
export const mockLogBrowserClient = (rowFor: (id: string) => unknown) => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
  from: () => ({ select: () => ({ eq: (_col: string, id: string) => ({
    maybeSingle: async () => ({ data: rowFor(id) ?? null, error: null }),
  }) }) }),
});
export const appliedOp = (opId: string, rev = 2, seq = 1): OpResult => ({ op_id: opId, status: "applied", rev, seq });
export const conflictEntity = (entity: Entity, rev: number, current: Record<string, unknown>, opId: string): OpResult =>
  ({ op_id: opId, status: "conflict", entity, current_rev: rev, current });
