/** Per-entity conflict merge rules (pure, no I/O). */
import type { Entity, SyncOp } from "./types";

export type Row<E extends Entity = Entity> = Record<string, unknown> & { readonly __entity?: E };
export const NEVER_MERGED: ReadonlySet<string> = new Set(["target_profiles", "target_proposals"]);
export const PLAN_DAY_EMPTY: Readonly<Record<string, unknown>> = { day_type_override: null, floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {}, day_complete_at: null };
export type PlanDayStamps = (field: string, slot?: string) => string;

export class MergeRefusedError extends Error {
  constructor(public readonly entity: string) { super(`${entity} is never merged — the server wins and the client discards its op`); this.name = "MergeRefusedError"; }
}

const PLAN_DAY_MAPS: ReadonlySet<string> = new Set(["swaps", "slot_notes", "item_overrides"]);
const stampKey = (field: string, slot: string) => `${field}\u0000${slot}`;
const isNewer = (a: string, b: string) => Date.parse(a) > Date.parse(b);
const noteText = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const noteLines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
const asMap = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
    : v !== null && typeof v === "object"
      ? `{${Object.keys(v as Record<string, unknown>).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
      : JSON.stringify(v ?? null);
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const threeWay = (mine: unknown, base: unknown, theirs: unknown, both: () => unknown) => (same(mine, base) ? theirs : same(theirs, base) ? mine : both());

export function newerWinsFields(local: Row, server: Row, localTs: string, serverTs: string): Row {
  const localWins = isNewer(localTs, serverTs);
  const out: Row = {};
  for (const key of new Set([...Object.keys(server), ...Object.keys(local)])) {
    out[key] = server[key] === undefined ? local[key] : local[key] === undefined ? server[key] : localWins ? local[key] : server[key];
  }
  return out;
}

export function joinNotes(a: unknown, b: unknown, aTs: string, bTs: string): string | undefined {
  const [first, second] = [noteText(a), noteText(b)];
  if (!first) return second || undefined;
  if (!second || first === second) return first;
  const [older, newer] = isNewer(aTs, bTs) ? [second, first] : [first, second];
  const [olderSet, newerList] = [new Set(noteLines(older)), noteLines(newer)];
  if (newerList.every((l) => olderSet.has(l))) return older;
  const newerSet = new Set(newerList);
  return [...olderSet].every((l) => newerSet.has(l)) ? newer : [older, ...newerList.filter((l) => !olderSet.has(l))].join("\n");
}

export function mergeNoteFromBase(base: unknown, mine: unknown, theirs: unknown, mineTs: string, theirsTs: string): string | undefined {
  const [from, ours, their] = [noteText(base), noteText(mine), noteText(theirs)];
  return their === from ? ours || undefined : ours === from ? their || undefined : joinNotes(their, ours, theirsTs, mineTs);
}

function settle(merged: Row, local: Row, server: Row): Row {
  const out: Row = { ...merged };
  const [rev, tomb] = [server.rev ?? local.rev, server.deleted_at ?? local.deleted_at];
  if (rev !== undefined) out.rev = rev;
  if (tomb !== undefined && tomb !== null) out.deleted_at = tomb;
  return out;
}

type EatenSlot = { eaten_at: string | null; changed_at: string; consumed?: unknown; history_epoch?: string };
function mergeEatenSlots(local: unknown, server: unknown): Record<string, EatenSlot> {
  const [mine, theirs] = [asMap(local) as Record<string, EatenSlot>, asMap(server) as Record<string, EatenSlot>];
  const out: Record<string, EatenSlot> = {};
  for (const slot of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const [l, s] = [mine[slot], theirs[slot]];
    out[slot] = !s ? l : !l || s.consumed || l.consumed || s.history_epoch !== l.history_epoch ? s : isNewer(l.changed_at, s.changed_at) ? l : s;
  }
  return out;
}

type StampedOp = { payload: Row; base_fields?: Row; client_ts: string; field_stamps?: Record<string, string> };
export function planDayStamps(ops: readonly StampedOp[]): PlanDayStamps {
  const [named, fields, slots]: [Record<string, string>, Record<string, string>, Record<string, string>] = [{}, {}, {}];
  for (const op of ops) {
    const [base, carried] = [op.base_fields ?? {}, op.field_stamps ?? {}];
    for (const field of Object.keys(op.payload)) {
      named[field] = op.client_ts;
      const fs = carried[field] ?? op.client_ts;
      if (!same(op.payload[field], base[field])) fields[field] = fs;
      if (!PLAN_DAY_MAPS.has(field)) continue;
      const [mine, was] = [asMap(op.payload[field]), asMap(base[field])];
      for (const slot of new Set([...Object.keys(mine), ...Object.keys(was)])) {
        const key = stampKey(field, slot);
        if (!same(mine[slot], was[slot])) slots[key] = carried[key] ?? fs;
      }
    }
  }
  const last = ops.at(-1)?.client_ts ?? "";
  return (field, slot) => (slot === undefined ? undefined : slots[stampKey(field, slot)]) ?? fields[field] ?? named[field] ?? last;
}

export function carriedPlanDayStamps(merged: Row, server: Row, stamps: PlanDayStamps): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of Object.keys(merged)) {
    if (field === "local_date" || field === "eaten_slots") continue;
    if (!same(merged[field], server[field])) out[field] = stamps(field);
    if (!PLAN_DAY_MAPS.has(field)) continue;
    const [mine, theirs] = [asMap(merged[field]), asMap(server[field])];
    for (const slot of new Set([...Object.keys(mine), ...Object.keys(theirs)])) if (!same(mine[slot], theirs[slot])) out[stampKey(field, slot)] = stamps(field, slot);
  }
  return out;
}

export function mergePlanDayFields(local: Row, base: Row, server: Row, localTs: string | PlanDayStamps, serverTs: string): Row {
  const stampOf: PlanDayStamps = typeof localTs === "string" ? () => localTs : localTs;
  const localWins = (field: string, slot?: string) => isNewer(stampOf(field, slot), serverTs);
  const out: Row = {};
  for (const field of Object.keys(local)) {
    if (field === "local_date") out[field] = local[field];
    else if (field === "eaten_slots") out[field] = mergeEatenSlots(local[field], server[field]);
    else if (!(field in base)) out[field] = localWins(field) || server[field] === undefined ? local[field] : server[field];
    else if (PLAN_DAY_MAPS.has(field)) {
      const [mine, was, theirs] = [asMap(local[field]), asMap(base[field]), asMap(server[field])];
      const merged: Record<string, unknown> = {};
      for (const slot of new Set([...Object.keys(theirs), ...Object.keys(was), ...Object.keys(mine)])) {
        const value = threeWay(mine[slot], was[slot], theirs[slot], () => (field === "slot_notes" ? joinNotes(mine[slot], theirs[slot], stampOf(field, slot), serverTs) : localWins(field, slot) ? mine[slot] : theirs[slot]));
        if (value !== undefined) merged[slot] = value;
      }
      out[field] = merged;
    } else out[field] = threeWay(local[field], base[field], server[field], () => (localWins(field) ? local[field] : server[field]));
  }
  return out;
}

function mergeItems(local: Row[], server: Row[], localTs: string, serverTs: string): Row[] {
  const byId = new Map<string, Row>(server.map((item) => [String(item.id), item]));
  for (const item of local) {
    const [id, other] = [String(item.id), byId.get(String(item.id))];
    byId.set(id, other ? newerWinsFields(item, other, localTs, serverTs) : item);
  }
  return [...byId.values()].sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")));
}

export function mergeEntity<E extends Entity>(entity: E, local: Row<E>, server: Row<E>, localTs: string, serverTs: string): Row<E> {
  if (NEVER_MERGED.has(entity)) throw new MergeRefusedError(entity);
  if (entity === "recipes") return settle({ ...local }, local, server) as Row<E>;
  const merged = newerWinsFields(local, server, localTs, serverTs);
  if (entity === "water_log") merged.cups = Math.max(Number(local.cups ?? 0), Number(server.cups ?? 0));
  else if (entity === "plan_days") merged.eaten_slots = mergeEatenSlots(local.eaten_slots, server.eaten_slots);
  else if (entity === "user_food_prefs" || entity === "log_entries" || entity === "gut_log") {
    const note = joinNotes(local.note, server.note, localTs, serverTs);
    if (note === undefined) delete merged.note;
    else merged.note = note;
    if (entity === "log_entries") merged.items = mergeItems(Array.isArray(local.items) ? (local.items as Row[]) : [], Array.isArray(server.items) ? (server.items as Row[]) : [], localTs, serverTs);
  }
  return settle(merged, local, server) as Row<E>;
}

export function rebaseOp(op: SyncOp, merged: unknown, currentRev: number): SyncOp {
  if (typeof merged !== "object" || merged === null || Array.isArray(merged)) throw new TypeError("rebaseOp: merged payload must be an object");
  return { ...op, op_id: crypto.randomUUID(), kind: op.kind === "create" ? "update" : op.kind, base_rev: currentRev, payload: merged as Record<string, unknown>, client_ts: new Date().toISOString() };
}
