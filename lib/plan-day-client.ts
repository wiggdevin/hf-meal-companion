/** Client `plan_days` writes: legacy store + normalized op-log mirror kept in sync. */
import { jsonInit } from "@/lib/client-http";
import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { invalidateMealSnapshot } from "@/lib/foods/meal-snapshot-store";
import { ruleMarkFromWire } from "@/lib/foods/rule-mark-wire";
import type { DayTypeChoice } from "@/lib/plan-day";
import { frozenTick, tickMutationId, unfreezeOnUntick } from "@/lib/plan/tick-freeze";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { getDay, loadStore, saveStoreFor } from "@/lib/store";
import { getRow, putRow } from "@/lib/sync/idb";
import { PLAN_DAY_EMPTY } from "@/lib/sync/merge";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { withPlanAuthority } from "@/lib/sync/plan-authority";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import { planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import type { ConsumedRecipeSnapshot, DayType, EatenSlotState, FoodComponent, RuleMark, SlotId, SlotOverride, StoredDay } from "@/lib/types";
export type PlanDayPatch = {
  dayTypeOverride?: DayType | null; floorDay?: boolean; swaps?: StoredDay["swaps"]; notes?: StoredDay["notes"];
  itemOverrides?: StoredDay["itemOverrides"]; eatenSlots?: Partial<Record<SlotId, EatenSlotState>>; dayCompleteAt?: string | null;
};
export type PlanWriteOpts = {
  account?: AccountHandle; held?: true; guard?: (day: StoredDay | undefined, patch: PlanDayPatch) => void;
};
type PlanDayRow = {
  local_date?: string; day_type_override?: string | null; floor_day?: boolean; swaps?: unknown; slot_notes?: unknown;
  item_overrides?: unknown; eaten_slots?: Partial<Record<SlotId, EatenSlotState>>; day_complete_at?: string | null; rev?: number;
};
const pendingRecipeUndos = new Map<string, string>();
const NAMED_FIELDS: readonly [keyof PlanDayPatch, string][] = [
  ["dayTypeOverride", "day_type_override"], ["floorDay", "floor_day"], ["swaps", "swaps"], ["notes", "slot_notes"], ["itemOverrides", "item_overrides"],
];
export const dayTypeChoicePatch = (choice: DayTypeChoice): PlanDayPatch => ({ dayTypeOverride: choice.dayType });
function legacyPatch(patch: PlanDayPatch): Partial<StoredDay> {
  const out: Partial<StoredDay> = {};
  if (patch.dayTypeOverride === null) out.dayTypeOverride = undefined;
  else if (patch.dayTypeOverride !== undefined) out.dayTypeOverride = patch.dayTypeOverride;
  if (patch.floorDay !== undefined) out.floorDay = patch.floorDay;
  if (patch.swaps !== undefined) out.swaps = patch.swaps;
  if (patch.notes !== undefined) out.notes = patch.notes;
  if (patch.itemOverrides !== undefined) out.itemOverrides = patch.itemOverrides;
  if (patch.eatenSlots !== undefined) {
    out.eaten = Object.fromEntries(Object.entries(patch.eatenSlots)
      .filter((e): e is [SlotId, EatenSlotState] => e[1]?.eaten_at !== null).map(([slot, mark]) => [slot, mark.eaten_at]));
    out.consumedSlots = Object.fromEntries(Object.entries(patch.eatenSlots)
      .filter((e): e is [SlotId, EatenSlotState & { consumed: ConsumedRecipeSnapshot }] => e[1]?.eaten_at !== null && e[1]?.consumed !== undefined)
      .map(([slot, mark]) => [slot, mark.consumed]));
  }
  if (patch.dayCompleteAt !== undefined) out.dayCompleteAt = patch.dayCompleteAt ?? undefined;
  return out;
}
function projectDay(h: AccountHandle, date: string, patch: PlanDayPatch): StoredDay {
  const store = loadStore();
  const day = withPlanAuthority({ ...store.days[date], date, ...legacyPatch(patch) });
  saveStoreFor(h, { ...store, days: { ...store.days, [date]: day } });
  return day;
}
async function projectOnlineEatenRow(h: AccountHandle, date: string, row: Record<string, unknown>): Promise<StoredDay> {
  const parsed = planDayProjectionSchema.safeParse(row);
  if (!parsed.success || row.user_id !== h.userId || row.local_date !== date) {
    throw new Error("The saved eaten mark could not be read. Try again.");
  }
  await putRow(h, "plan_days", date, row);
  await invalidateMealSnapshot(h);
  return projectDay(h, date, { eatenSlots: parsed.data.eaten_slots ?? {} });
}
function patchPlanDay(date: string, makePatch: (day: StoredDay | undefined) => PlanDayPatch, opts: PlanWriteOpts = {}): Promise<StoredDay> {
  const h = opts.account ?? accountHandle();
  const write = async () => {
    const day = getDay(date), patch = makePatch(day);
    const check = opts.guard && (() => opts.guard?.(day, patch));
    check?.();
    return writePlanDay(h, date, patch, check);
  };
  return opts.held ? write() : serializePlanDay(date, write);
}
export const savePlanDay = (date: string, patch: PlanDayPatch, opts?: PlanWriteOpts): Promise<StoredDay> => patchPlanDay(date, () => patch, opts);
async function writePlanDay(h: AccountHandle, date: string, patch: PlanDayPatch, check?: () => void): Promise<StoredDay> {
  const prospective: StoredDay = { ...(getDay(date) ?? { date }), ...legacyPatch(patch) };
  const mirror = (await getRow(h, "plan_days", date)) as PlanDayRow | undefined;
  const rev = typeof mirror?.rev === "number" ? mirror.rev : null;
  const whole: Record<string, unknown> = {
    day_type_override: patch.dayTypeOverride !== undefined ? patch.dayTypeOverride : (prospective.dayTypeOverride ?? mirror?.day_type_override ?? null),
    floor_day: prospective.floorDay ?? mirror?.floor_day ?? false,
    swaps: prospective.swaps ?? mirror?.swaps ?? {},
    slot_notes: prospective.notes ?? mirror?.slot_notes ?? {},
    item_overrides: prospective.itemOverrides ?? mirror?.item_overrides ?? {},
  };
  const named = rev === null ? whole : Object.fromEntries(NAMED_FIELDS.filter(([key]) => patch[key] !== undefined).map(([, col]) => [col, whole[col]]));
  const payload = {
    local_date: date, ...named,
    ...(patch.eatenSlots !== undefined ? { eaten_slots: patch.eatenSlots } : {}),
    ...(patch.dayCompleteAt !== undefined ? { day_complete_at: patch.dayCompleteAt } : {}),
  };
  const baseFields = Object.fromEntries(Object.keys(payload)
    .filter((f) => f !== "local_date" && f !== "eaten_slots")
    .map((f) => [f, rev === null ? PLAN_DAY_EMPTY[f] ?? null : (mirror as Record<string, unknown> | undefined)?.[f] ?? PLAN_DAY_EMPTY[f] ?? null]));
  await enqueueWithRow(h, { ...mirror, ...payload, rev: (rev ?? 0) + 1 }, {
    op_id: crypto.randomUUID(), entity: "plan_days", entity_id: date, kind: rev === null ? "create" : "update",
    base_rev: rev, payload, client_ts: new Date().toISOString(), base_fields: baseFields,
  }, Date.now(), check);
  return projectDay(h, date, patch);
}
export const toggleFloorDay = (date: string): Promise<StoredDay> => patchPlanDay(date, (day) => ({ floorDay: !(day?.floorDay ?? false) }));
export function saveSwap(date: string, slot: SlotId, mealId: string | null): Promise<StoredDay> {
  const mutationId = crypto.randomUUID();
  return patchPlanDay(date, (day) => {
    const swaps = { ...(day?.swaps ?? {}) };
    if (mealId === null) delete swaps[slot]; else swaps[slot] = mealId;
    const itemOverrides = { ...(day?.itemOverrides ?? {}) };
    itemOverrides[slot] = { ...(itemOverrides[slot] ?? { baseMealId: null, components: [], followPlan: true }), mutationId };
    return { swaps, itemOverrides };
  });
}
export function saveItemOverride(date: string, slot: SlotId, override: SlotOverride | null, opts?: PlanWriteOpts): Promise<StoredDay> {
  const mutationId = crypto.randomUUID();
  return patchPlanDay(date, (day) => ({ itemOverrides: withOverride(day, slot, override, mutationId) }), opts);
}
function withOverride(day: StoredDay | undefined, slot: SlotId, override: SlotOverride | null, mutationId: string): NonNullable<StoredDay["itemOverrides"]> {
  const current = { ...(day?.itemOverrides ?? {}) };
  if (override === null) delete current[slot];
  else current[slot] = !override.followPlan || override.cleared || override.removed || override.added ? { ...override, mutationId } : override;
  return current;
}
/** A slot and its Eaten mark in one write, so that a failure cannot leave the one without the other. */
export function saveSlotAndMark(date: string, slot: SlotId, override: SlotOverride | null, eatenAt: string | null, changedAt: string, opts: PlanWriteOpts = {}): Promise<StoredDay> {
  const h = opts.account ?? accountHandle(), mutationId = crypto.randomUUID();
  const write = async () => {
    const mirror = await getRow(h, "plan_days", date) as PlanDayRow | undefined, day = getDay(date);
    const patch: PlanDayPatch = { itemOverrides: withOverride(day, slot, override, mutationId), eatenSlots: withMark(day, mirror, slot, eatenAt, changedAt) };
    const check = opts.guard && (() => opts.guard?.(day, patch));
    check?.();
    return writePlanDay(h, date, patch, check);
  };
  return opts.held ? write() : serializePlanDay(date, write);
}
async function recipeConsumedCall(
  h: AccountHandle, method: "POST" | "DELETE", body: Record<string, unknown>, conflictCopy: string, fallbackCopy: string,
): Promise<{ row: Record<string, unknown>; ruleMark?: unknown }> {
  const response = await accountFetch(h, "/api/recipes/consumed", jsonInit(method, body, { cache: "no-store" }), { budget: "prefs" });
  if (!response.ok) {
    const detail = await accountJson<{ message?: string }>(h, response);
    throw new Error(response.status === 409 ? conflictCopy : detail.message ?? fallbackCopy);
  }
  return accountJson<{ row: Record<string, unknown>; ruleMark?: unknown }>(h, response);
}
export function saveRecipeEatenSlot(
  date: string, slot: SlotId, selection: AcceptedRecipeSelection, actualServings: number, requestId: string,
): Promise<{ day: StoredDay; ruleMark: RuleMark | null }> {
  if (!Number.isFinite(actualServings) || actualServings <= 0 || actualServings > 20 || selection.localDate !== date || selection.slotId !== slot) {
    return Promise.reject(new Error("Invalid accepted meal or eaten amount."));
  }
  const h = accountHandle();
  return serializePlanDay(date, async () => {
    const result = await recipeConsumedCall(h, "POST", {
      requestId, localDate: date, slotId: slot, selectionId: selection.id, planRevision: selection.planRevision, actualServings,
    }, "This meal changed. Refresh Today and open it again.", "The eaten mark did not save. Try again.");
    return { day: await projectOnlineEatenRow(h, date, result.row), ruleMark: ruleMarkFromWire(result.ruleMark) };
  });
}
export function saveEatenSlot(
  date: string, slot: SlotId, eatenAt: string | null, changedAt: string,
  generated?: { baseMealId: string; title: string; components: FoodComponent[] },
): Promise<StoredDay> {
  const h = accountHandle();
  return serializePlanDay(date, async () => {
    const mirror = await getRow(h, "plan_days", date) as PlanDayRow | undefined;
    const day = getDay(date), previousMark = mirror?.eaten_slots?.[slot];
    if (eatenAt === null && (previousMark?.consumed || day?.consumedSlots?.[slot])) {
      if (!previousMark?.consumed || !previousMark.changed_at) throw new Error("Refresh Today before undoing this logged recipe.");
      const key = `${h.userId}:${date}:${slot}:${previousMark.changed_at}`;
      const requestId = pendingRecipeUndos.get(key) ?? crypto.randomUUID();
      pendingRecipeUndos.set(key, requestId);
      const result = await recipeConsumedCall(h, "DELETE", {
        requestId, localDate: date, slotId: slot, expectedChangedAt: previousMark.changed_at,
      }, "This logged meal changed. Refresh Today before undoing it.", "The undo did not save. Try again.");
      const saved = await projectOnlineEatenRow(h, date, result.row);
      pendingRecipeUndos.delete(key);
      return saved;
    }
    if (eatenAt && (previousMark?.consumed || day?.consumedSlots?.[slot])) {
      throw new Error("This consumed recipe is already logged. Undo it before logging again.");
    }
    const itemOverrides = { ...(day?.itemOverrides ?? {}) }, previous = itemOverrides[slot];
    let overridesChanged = false;
    if (eatenAt && generated && (!previous || previous.followPlan) && !previous?.cleared) {
      itemOverrides[slot] = frozenTick(previous, generated, tickMutationId(date, slot, eatenAt));
      overridesChanged = true;
    } else if (eatenAt === null) {
      const restored = unfreezeOnUntick(previous, date, slot, [previousMark?.eaten_at ?? undefined, day?.eaten?.[slot]]);
      if (restored !== previous) {
        if (restored) itemOverrides[slot] = restored; else delete itemOverrides[slot];
        overridesChanged = true;
      }
    }
    return writePlanDay(h, date, { ...(overridesChanged ? { itemOverrides } : {}), eatenSlots: withMark(day, mirror, slot, eatenAt, changedAt) });
  });
}
function withMark(day: StoredDay | undefined, mirror: PlanDayRow | undefined, slot: SlotId, eatenAt: string | null, changedAt: string): NonNullable<PlanDayPatch["eatenSlots"]> {
  const previous = mirror?.eaten_slots?.[slot];
  return {
    ...localEatenSlots(day), ...(mirror?.eaten_slots ?? {}),
    [slot]: {
      eaten_at: eatenAt, changed_at: stampAfter(changedAt, previous?.changed_at ?? day?.eaten?.[slot]),
      ...(previous?.history_epoch ? { history_epoch: previous.history_epoch } : {}),
    },
  };
}
// Bump ties by +1 ms so same-instant undo wins against server tie-breaking.
const stampAfter = (changedAt: string, current: string | undefined): string => {
  const previous = current ? Date.parse(current) : NaN;
  return Number.isFinite(previous) && Date.parse(changedAt) === previous ? new Date(previous + 1).toISOString() : changedAt;
};
const localEatenSlots = (day: StoredDay | undefined): Partial<Record<SlotId, EatenSlotState>> =>
  Object.fromEntries(Object.entries(day?.eaten ?? {})
    .filter((e): e is [SlotId, string] => typeof e[1] === "string")
    .map(([slot, eatenAt]) => [slot, { eaten_at: eatenAt, changed_at: eatenAt, ...(day?.consumedSlots?.[slot] ? { consumed: day.consumedSlots[slot] } : {}) }]));
const withNote = (notes: StoredDay["notes"], slot: SlotId, note: string) => {
  const next = { ...(notes ?? {}) };
  if (note.trim()) next[slot] = note.trim(); else delete next[slot];
  return next;
};
export const saveSlotNote = (date: string, slot: SlotId, note: string, opts?: PlanWriteOpts): Promise<StoredDay> =>
  patchPlanDay(date, (day) => ({ notes: withNote(day?.notes, slot, note) }), opts);
export function saveMealEdit(
  date: string, slot: SlotId, baseMealId: string | null,
  edit: { components?: FoodComponent[] | null; planned: FoodComponent[]; note?: string; time?: string | null; title?: string | null },
  opts?: PlanWriteOpts,
): Promise<StoredDay> {
  if (edit.time !== undefined && edit.time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(edit.time)) {
    return Promise.reject(new Error("Choose a valid meal time."));
  }
  const mutationId = edit.components !== undefined || edit.title !== undefined ? crypto.randomUUID() : null;
  return patchPlanDay(date, (day) => {
    const itemOverrides = { ...(day?.itemOverrides ?? {}) };
    const override: SlotOverride = itemOverrides[slot] ? { ...itemOverrides[slot]!, baseMealId } : { baseMealId, components: edit.planned, followPlan: true };
    if (edit.components === null) { override.components = edit.planned; override.followPlan = true; }
    else if (edit.components !== undefined) { override.components = edit.components; delete override.followPlan; }
    if (edit.time === null) delete override.time; else if (edit.time !== undefined) override.time = edit.time;
    if (edit.components === null || edit.title === null) delete override.title;
    else if (edit.title !== undefined) { const title = edit.title.trim().slice(0, 80); if (title) override.title = title; else delete override.title; }
    if (mutationId) override.mutationId = mutationId;
    if (edit.components === null || (edit.components?.length ?? 0) > 0 || !!edit.title?.trim()) { delete override.cleared; delete override.removed; }
    if (override.followPlan && override.time === undefined && override.title === undefined && override.mutationId === undefined) delete itemOverrides[slot];
    else itemOverrides[slot] = override;
    return edit.note !== undefined ? { itemOverrides, notes: withNote(day?.notes, slot, edit.note) } : { itemOverrides };
  }, opts);
}
