/** Pure `user_settings` intent/baseline algebra: one unsent op, frozen generation on send, never promote legacy ops. */
import { normalizePreferenceFlags } from "../profile/onboarding-state";
import type { OutboxOp } from "./idb";
import type { SyncOp } from "./types";

export const [SETTINGS_ENTITY, USER_SETTINGS_KEY, BASELINE_KEY, HELD_INTENTS_KEY] =
  ["user_settings", "settings", "settings_baseline", "settings_held_intents"] as const;

export type SettingsRow = Record<string, unknown>;
/** `renamed`: the phone lists a rule stored as OLD_NAME under NEW_NAME. The rule is on there, so an earlier take-off ends. */
export type SetDelta = { add: string[]; remove: string[]; renamed?: true };
export type SettingsIntent = { key: string; value: unknown; sub?: string[]; delta?: SetDelta; flags?: SetDelta; fill?: true; unseen?: true };
export type SettingsGeneration = { intents: SettingsIntent[]; generation: number };
export type SettingsOp = OutboxOp & Partial<SettingsGeneration>;
export type SettingsBaseline = { row: SettingsRow; rev: number | null; generation: number; intents: SettingsIntent[]; sent: string | null };
export type SettingsSettlement =
  | { status: "pull" | "conflict"; row: SettingsRow; rev: number }
  | { status: "applied"; rev: number }
  | { status: "duplicate" | "drop" };
export type SettingsWrite<T> = { row: SettingsRow; op: SyncOp & Partial<SettingsGeneration>; result: T; retire: readonly string[]; meta: readonly { key: string; value: unknown }[] };

export const EMPTY_STATE: SettingsBaseline = { row: {}, rev: null, generation: 0, intents: [], sent: null };
export const SUBKEYED: ReadonlySet<string> = new Set(["diet_prefs"]);
export const SET_CAPS = { cuisines: 6, tasteDislikes: 50, companionsHidden: 8 } as const;
const SET_COLUMNS = new Map<string, number>([["cuisines", SET_CAPS.cuisines], ["companions_hidden", SET_CAPS.companionsHidden]]);
const SERVER_OWNED = new Set(["user_id", "rev", "seq", "created_at", "updated_at"]);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isDelta = (d: unknown) => d === undefined || (isObj(d) && isStrArr(d.add) && isStrArr(d.remove));
const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isServerWritable = (k: string) => k === "cuisines" || SUBKEYED.has(k);
const neverSawRow = (s: SettingsBaseline) => s.rev === null || s.rev === 0;
const sameValue = (a: unknown, b: unknown) => Object.is(a, b) || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));
const unmetIntents = (row: SettingsRow, intents: readonly SettingsIntent[]) => intents.filter((i) => !i.fill || !isFilled(row[i.key]));
const isIntent = (v: unknown): v is SettingsIntent => typeof v === "object" && v !== null && typeof (v as SettingsIntent).key === "string";
const storedIntent = (i: SettingsIntent): SettingsIntent =>
  (i.sub === undefined || isStrArr(i.sub)) && isDelta(i.delta) && isDelta(i.flags) ? withBothNames(i) : { key: i.key, value: i.value };

export const isFilled = (v: unknown): boolean => (typeof v === "string" ? v.trim() !== "" : v !== null && v !== undefined);
export const pendingSettingsOps = (ops: readonly OutboxOp[]): SettingsOp[] =>
  ops.filter((op) => op.entity === SETTINGS_ENTITY && (op.kind === "create" || op.kind === "update")).sort((a, b) => a.seq - b.seq);
export const opKind = (baseRev: number | null): SyncOp["kind"] => (baseRev === null || baseRev === 0 ? "create" : "update");

/** The peanut rule was once saved under OLD_NAME. Both names are one rule, and either one keeps it on. */
const OLD_NAME = "no_nuts", NEW_NAME = "no_peanuts";
const deltaOf = (before: readonly string[], after: readonly string[]): SetDelta => ({ add: after.filter((k) => !before.includes(k)), remove: before.filter((k) => !after.includes(k)) });
const composeDelta = (a: SetDelta, b: SetDelta): SetDelta => ({
  add: [...new Set([...a.add.filter((k) => !b.remove.includes(k)), ...b.add])],
  remove: [...new Set([...a.remove.filter((k) => !b.add.includes(k) && !(b.renamed && hasRule([k], NEW_NAME))), ...b.remove])],
  ...(a.renamed || b.renamed ? { renamed: true as const } : {}),
});
const namesOf = (f: string) => (f === OLD_NAME || f === NEW_NAME ? [OLD_NAME, NEW_NAME] : [f]);
const hasRule = (flags: readonly string[], f: string) => namesOf(f).some((name) => flags.includes(name));
/** A rule in the `saved` list goes off under both names, because another phone can have saved it under the other one by now.
 *  A rule that only this phone added goes off under its own name: the other name then comes from someone who just added it. */
function ruleDelta(before: readonly string[], after: readonly string[], saved: readonly string[]): SetDelta {
  const off = before.filter((f) => !hasRule(after, f));
  return {
    add: after.filter((f) => !hasRule(before, f)), remove: [...new Set(off.flatMap((f) => (hasRule(saved, f) ? namesOf(f) : [f])))],
    ...(before.includes(OLD_NAME) && after.includes(NEW_NAME) ? { renamed: true as const } : {}),
  };
}
/** The app version before this one took a rule off under the one name it had read. Nobody picks a rule under OLD_NAME, so that one was saved.
 *  A list that still has the rule only lost its second name, so the rule was never taken off. */
function withBothNames(i: SettingsIntent): SettingsIntent {
  if (!i.flags?.remove.includes(OLD_NAME)) return i;
  const { add, remove } = i.flags, on = isObj(i.value) && hasRule(strings(i.value.flags), NEW_NAME);
  return { ...i, flags: on ? { add, remove: remove.filter((f) => f !== OLD_NAME), renamed: true } : { ...i.flags, remove: [...new Set([...remove, NEW_NAME])] } };
}
function applyDelta(base: unknown, delta: SetDelta, cap: number, unseen = false): string[] {
  let out = strings(base).filter((k) => !delta.remove.includes(k));
  // The phone that picked never had this list (no first pull yet), so on a full one its picks replace the oldest others.
  if (unseen && out.length >= cap) {
    const fresh = delta.add.filter((k) => !out.includes(k));
    const drop = new Set(out.filter((k) => !delta.add.includes(k)).slice(0, fresh.length));
    out = out.filter((k) => !drop.has(k));
  }
  for (const k of delta.add) if (!out.includes(k) && out.length < cap) out.push(k);
  return out;
}
const tasteList = (taste: unknown): string[] | null =>
  taste === undefined ? [] : !isObj(taste) || Object.keys(taste).some((k) => k !== "dislikes") ? null
    : !has(taste, "dislikes") ? [] : isStrArr(taste.dislikes) ? taste.dislikes : null;

/** `saved`: the value in the saved settings. `before` can hold changes of this phone as well. */
function editIntent(key: string, before: unknown, after: unknown, saved: unknown): SettingsIntent {
  if (SET_COLUMNS.has(key) && (before === undefined || isStrArr(before)) && isStrArr(after)) return { key, value: after, delta: deltaOf(before ?? [], after), ...(key === "cuisines" && before === undefined ? { unseen: true as const } : {}) };
  // Clearing the whole diet is saved as emptying it here, so it takes off only the rules and foods to skip that this phone showed.
  if (key === "diet_prefs" && isObj(before) && !after) after = before.taste === undefined ? {} : { taste: { dislikes: [] } };
  if (SUBKEYED.has(key) && (isObj(before) || !before) && isObj(after)) {
    const old = isObj(before) ? before : {};
    // Diet rules are saved as the rules added and removed here, so a rule this phone never showed cannot be cleared by it.
    const sub = [...new Set([...Object.keys(old), ...Object.keys(after)])].filter((k) => !sameValue(old[k], after[k]));
    const flags = sub.includes("flags") ? { flags: ruleDelta(strings(old.flags), strings(after.flags), strings(isObj(saved) ? saved.flags : undefined)) } : {};
    if (key === "diet_prefs" && sub.includes("taste") && has(after, "taste")) {
      const [was, now] = [tasteList(old.taste), tasteList(after.taste)];
      if (was !== null && now !== null) return { key, value: after, sub, delta: deltaOf(was, now), ...flags };
    }
    return { key, value: after, sub, ...flags };
  }
  return { key, value: after };
}

function applyIntent(current: unknown, intent: SettingsIntent): unknown {
  if (intent.fill && isFilled(current)) return current;
  // A clear made before any settings were shown takes nothing off a diet that was saved elsewhere.
  if (intent.key === "diet_prefs" && !intent.value && isObj(current)) return current;
  const cap = SET_COLUMNS.get(intent.key);
  if (cap !== undefined && intent.delta) return applyDelta(current, intent.delta, cap, intent.unseen);
  if (!intent.sub || !isObj(intent.value)) return intent.value;
  const next: Record<string, unknown> = isObj(current) ? { ...current } : {};
  for (const k of intent.sub) {
    if (k === "flags" && intent.flags) {
      // A stored list that cannot be read holds foods back. Only an edit that adds a rule replaces it.
      // A name that this app does not know also holds foods back, and is never taken off.
      const remove = intent.flags.remove.filter((f) => normalizePreferenceFlags([f]).length === 1);
      if (next.flags === undefined || isStrArr(next.flags) || intent.flags.add.length > 0) {
        const flags = applyDelta(next.flags, { add: intent.flags.add, remove }, Infinity);
        next.flags = intent.flags.renamed && flags.includes(OLD_NAME) ? [...new Set([...flags.filter((f) => f !== OLD_NAME), NEW_NAME])] : flags;
      }
    } else if (!has(intent.value, k)) delete next[k];
    else if (k === "taste" && intent.delta) next.taste = { dislikes: applyDelta(isObj(next.taste) ? next.taste.dislikes : undefined, intent.delta, SET_CAPS.tasteDislikes) };
    else next[k] = intent.value[k];
  }
  return next;
}

function composeIntents(a: SettingsIntent, b: SettingsIntent): SettingsIntent {
  const { key, value } = b;
  if (b.fill) return b;
  if (SET_COLUMNS.has(key)) return a.delta && b.delta ? { key, value, delta: composeDelta(a.delta, b.delta), ...(a.unseen ? { unseen: a.unseen } : {}) } : { key, value };
  const [early, late] = [a.sub, b.sub];
  if (!early || !late) return { key, value };
  const joined = (k: string, x?: SetDelta, y?: SetDelta) => !late.includes(k) ? x : !early.includes(k) ? y : x && y && composeDelta(x, y);
  const [delta, flags] = [joined("taste", a.delta, b.delta), joined("flags", a.flags, b.flags)];
  return { key, value, sub: [...new Set([...early, ...late])], ...(delta ? { delta } : {}), ...(flags ? { flags } : {}) };
}

/** An older version stored the whole rule list. It is compared with the stored row; without one it only adds rules. When that version
 *  had read newer settings already, the row is newer than the change, and a rule that they brought can still read as taken off. */
function withRuleDelta(i: SettingsIntent, before?: SettingsRow): SettingsIntent {
  if (i.key !== "diet_prefs" || i.flags || !i.sub?.includes("flags") || !isObj(i.value)) return i;
  const old = strings(before && isObj(before.diet_prefs) ? before.diet_prefs.flags : undefined);
  return { ...i, flags: ruleDelta(old, strings(i.value.flags), old) };
}
export const upgradeIntents = (row: SettingsRow, intents: readonly SettingsIntent[]) =>
  intents.map((i) => (i.sub || i.delta || !isServerWritable(i.key) ? withRuleDelta(i, row) : editIntent(i.key, row[i.key] ?? (i.key === "cuisines" ? [] : undefined), i.value, row[i.key])));

export const stripServerOwned = (row: SettingsRow): SettingsRow =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !SERVER_OWNED.has(k)));

export function payloadOf(row: SettingsRow, ...lists: readonly (readonly SettingsIntent[])[]): SettingsRow {
  const payload = stripServerOwned(row);
  for (const list of lists) for (const i of list) payload[i.key] = applyIntent(payload[i.key], i);
  return payload;
}

export function mergeIntents(...lists: readonly (readonly SettingsIntent[])[]): SettingsIntent[] {
  const byKey = new Map<string, SettingsIntent>();
  for (const list of lists) for (const i of list) { const p = byKey.get(i.key); byKey.set(i.key, p ? composeIntents(p, i) : i); }
  return [...byKey.values()];
}
export const diffIntents = (row: SettingsRow, payload: SettingsRow): SettingsIntent[] =>
  Object.entries(payload).filter(([k, v]) => !SERVER_OWNED.has(k) && !sameValue(row[k], v)).map(([key, value]) => ({ key, value }));
export function foldQueued(base: SettingsRow, intents: readonly SettingsIntent[], payload: SettingsRow, fills: readonly SettingsIntent[] = [], saved = base): SettingsIntent[] {
  const byKey = new Map(intents.map((i) => [i.key, i]));
  for (const [key, value] of Object.entries(payload)) {
    if (SERVER_OWNED.has(key)) continue;
    const prev = byKey.get(key);
    const typed = prev !== undefined && (prev.sub !== undefined || prev.delta !== undefined);
    if (typed && sameValue(applyIntent(base[key], prev), value)) continue; // keep remove+re-add typed intent
    if (sameValue(base[key], value)) { byKey.delete(key); continue; }
    if (prev && sameValue(applyIntent(base[key], prev), value)) continue;
    byKey.set(key, fills.find((i) => i.key === key && sameValue(i.value, value)) ?? editIntent(key, base[key], value, saved[key]));
  }
  return [...byKey.values()];
}
export function frozenIntents(stored: SettingsBaseline | null, op: SettingsOp): { intents: SettingsIntent[]; held: SettingsIntent[] } | undefined {
  if (!op.intents) return undefined;
  const checked = op.intents.filter(isIntent).map(storedIntent);
  if (stored !== null && stored.rev !== null && op.base_rev === stored.rev) return { intents: upgradeIntents(stored.row, checked), held: [] };
  const [intents, held]: [SettingsIntent[], SettingsIntent[]] = [[], []];
  for (const i of checked) {
    if (i.sub !== undefined || i.delta !== undefined || !isServerWritable(i.key)) intents.push(withRuleDelta(i));
    else if (i.key === "diet_prefs" && isObj(i.value)) {
      if (has(i.value, "taste")) held.push({ key: "diet_prefs.taste", value: i.value.taste });
      intents.push(withRuleDelta({ key: i.key, value: i.value, sub: Object.keys(i.value).filter((k) => k !== "taste") }));
    } else held.push(i);
  }
  return { intents, held };
}
function withoutHeld(payload: SettingsRow, held: readonly SettingsIntent[]): SettingsRow {
  const out: SettingsRow = { ...payload };
  for (const i of held) {
    if (i.key === "diet_prefs.taste" && isObj(out.diet_prefs)) { const next = { ...out.diet_prefs }; delete next.taste; out.diet_prefs = next; }
    else if (i.key !== "diet_prefs.taste") delete out[i.key];
  }
  return out;
}
export function withFrozenIntents(stored: SettingsBaseline | null, queued: readonly SettingsOp[]): { queued: SettingsOp[]; held: SettingsIntent[] } {
  if (stored === null || stored.sent === null) return { queued: [...queued], held: [] };
  let held: SettingsIntent[] = [];
  const out = queued.map((op) => {
    if (op.op_id !== stored.sent) return op;
    const frozen = frozenIntents(stored, op);
    if (!frozen || sameValue(frozen.intents, op.intents)) return op;
    held = frozen.held;
    return { ...op, intents: frozen.intents, payload: withoutHeld(op.payload, frozen.held) };
  });
  return { queued: out, held };
}

export function foldEdit(current: SettingsRow, intents: readonly SettingsIntent[], payload: SettingsRow, fill: readonly string[] = [], saved = current): SettingsIntent[] {
  const byKey = new Map(intents.map((i) => [i.key, i]));
  for (const [key, value] of Object.entries(payload)) {
    if (SERVER_OWNED.has(key) || sameValue(current[key], value)) continue;
    const edit: SettingsIntent = fill.includes(key) ? { key, value, fill: true } : editIntent(key, current[key], value, saved[key]);
    const prev = byKey.get(key);
    byKey.set(key, prev ? composeIntents(prev, edit) : edit);
  }
  return [...byKey.values()];
}

export function normalizeBaseline(value: unknown, queued: readonly SettingsOp[] = []): SettingsBaseline | null {
  if (typeof value !== "object" || value === null) return null;
  const s = value as Partial<SettingsBaseline>;
  const row = (typeof s.row === "object" && s.row !== null ? s.row : {}) as SettingsRow;
  const state: SettingsBaseline = {
    row, rev: typeof s.rev === "number" ? s.rev : null, generation: typeof s.generation === "number" ? s.generation : 0,
    intents: [], sent: typeof s.sent === "string" ? s.sent : null,
  };
  // The waiting changes were made on top of the one already sent. When the row moved since, the sent diet rules are what the phone showed then.
  const sent = inFlight(state, queued), changesRules = sent?.intents?.some((i) => isIntent(i) && i.key === "diet_prefs" && (!i.sub || i.sub.includes("flags")));
  const known = payloadOf(row, (sent && frozenIntents(state, sent)?.intents) ?? []);
  const before = sent && sent.base_rev !== state.rev && changesRules ? { ...known, diet_prefs: sent.payload.diet_prefs } : known;
  return { ...state, intents: upgradeIntents(before, Array.isArray(s.intents) ? s.intents.filter(isIntent).map(storedIntent) : []) };
}

export const pendingRev = (state: SettingsBaseline, sent: SettingsOp | null) =>
  state.rev === null && sent === null ? null : Math.max(state.rev ?? 0, sent === null ? 0 : (sent.base_rev ?? 0) + 1);

export const settingsMirror = (state: SettingsBaseline | null, sent: SettingsOp | null): SettingsRow => ({
  ...payloadOf(state?.row ?? {}, sent?.intents ?? [], state?.intents ?? []),
  rev: (state?.rev ?? 0) + (sent === null ? 0 : 1) + ((state?.intents.length ?? 0) > 0 ? 1 : 0),
});

export function looseRecovery(row: SettingsRow, queued: readonly SettingsOp[]): SettingsIntent[] {
  let intents: SettingsIntent[] = [];
  // Without a baseline a queued diet or list is compared with the write before it. Only a write on this very row can be compared
  // with the row; else the newest list adds to the saved one, and an empty list changes nothing. It can be older than the row, so it replaces none.
  const onRow = queued[0]?.base_rev === row.rev, now: SettingsRow = { ...row };
  const shown: SettingsRow = onRow ? { ...row } : {};
  for (const op of queued) {
    const payload = { ...op.payload };
    for (const key of ["diet_prefs", ...SET_COLUMNS.keys()]) {
      const diet = key === "diet_prefs";
      if (!has(payload, key) || (diet && !isObj(row.diet_prefs))) continue;
      const sent = payload[key] ?? (diet ? {} : []);
      const onlyAdds = !diet && !onRow;
      payload[key] = applyIntent(onlyAdds ? row[key] : now[key], { ...editIntent(key, shown[key], sent, onRow ? row[key] : undefined), unseen: undefined });
      if (!onlyAdds) [now[key], shown[key]] = [payload[key], sent];
    }
    intents = foldQueued(row, intents, payload, (op.intents ?? []).filter((i) => isIntent(i) && i.fill));
  }
  return unmetIntents(row, intents).filter((i) => i.key !== "time_zone" || isFilled(i.value));
}

export function unconfirmedWrite<T>(queued: readonly SettingsOp[], writer: SyncOp, result: T): SettingsWrite<T> {
  const baseRev = queued[0].base_rev;
  const payload = Object.assign({}, ...queued.map((op) => op.payload), stripServerOwned(writer.payload)) as SettingsRow;
  return {
    row: { ...payload, rev: (baseRev ?? 0) + 1 },
    op: { op_id: writer.op_id, entity: SETTINGS_ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(baseRev), base_rev: baseRev, payload, client_ts: writer.client_ts },
    result, retire: queued.map((op) => op.op_id), meta: [],
  };
}

export const inFlight = (state: SettingsBaseline | null, queued: readonly SettingsOp[]) =>
  state === null || state.sent === null ? null : queued.find((op) => op.op_id === state.sent) ?? null;

export function confirmedWrite<T>(
  mirror: SettingsRow, stored: SettingsBaseline | null, queued: readonly SettingsOp[],
  writer: SyncOp, result: T, fill: readonly string[] = [],
): SettingsWrite<T> {
  const sent = inFlight(stored, queued);
  const frozen = sent?.intents ?? [];
  const state: SettingsBaseline = stored ?? {
    row: { ...mirror }, rev: queued.length > 0 ? queued[0].base_rev : typeof mirror.rev === "number" ? mirror.rev : null,
    generation: 0, intents: mergeIntents(queued.flatMap((op) => diffIntents({}, op.payload))), sent: null,
  };
  const known = payloadOf(state.row, frozen);
  let intents = state.intents;
  // An op with changes of its own has them in the baseline already. Its payload can still be the whole rule list of an older version.
  if (stored !== null) for (const op of queued) if (op !== sent && !op.intents) intents = foldQueued(known, intents, op.payload, [], state.row);
  intents = foldEdit(mirror, intents, writer.payload, fill, state.row);
  const baseRev = pendingRev(state, sent);
  const next: SettingsBaseline = { ...state, generation: state.generation + 1, intents, sent: sent?.op_id ?? null };
  return {
    row: settingsMirror(next, sent),
    op: { op_id: writer.op_id, entity: SETTINGS_ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(baseRev), base_rev: baseRev, payload: payloadOf(state.row, frozen, intents), client_ts: writer.client_ts, intents, generation: next.generation },
    result, retire: queued.filter((op) => op !== sent).map((op) => op.op_id), meta: [{ key: BASELINE_KEY, value: next }],
  };
}

export function settledGeneration(stored: SettingsBaseline | null, op: OutboxOp | null, queued: readonly SettingsOp[]): SettingsOp | null {
  if (op === null) return null;
  const held = queued.find((p) => p.op_id === op.op_id);
  if (stored === null || stored.sent === null) return held ?? null;
  return stored.sent !== op.op_id ? null : held ?? { ...op, generation: 0, intents: diffIntents(stored.row, op.payload) };
}

const afterApplied = (known: SettingsBaseline, settled: SettingsOp | null, rev: number): SettingsBaseline => {
  const ahead = known.rev === null || rev > known.rev;
  return { row: ahead && settled ? stripServerOwned(settled.payload) : known.row, rev: ahead ? rev : known.rev, generation: known.generation, intents: known.intents, sent: null };
};

export function nextState(stored: SettingsBaseline | null, settled: SettingsOp | null, settlement: SettingsSettlement, queued: readonly SettingsOp[]): SettingsBaseline {
  const known = stored ?? EMPTY_STATE;
  if (settlement.status === "pull") {
    if (known.rev !== null && settlement.rev <= known.rev) return known;
    return { ...known, row: stripServerOwned(settlement.row), rev: settlement.rev, intents: neverSawRow(known) && inFlight(known, queued) === null ? looseRecovery(settlement.row, queued) : unmetIntents(settlement.row, known.intents) };
  }
  if (settlement.status === "conflict") {
    return { row: stripServerOwned(settlement.row), rev: settlement.rev, sent: null, generation: known.generation, intents: unmetIntents(settlement.row, mergeIntents((settled ? frozenIntents(known, settled)?.intents : undefined) ?? [], known.intents)) };
  }
  if (settlement.status === "applied") return afterApplied(known, settled, settlement.rev);
  if (settlement.status === "duplicate") {
    const base = settled?.base_rev ?? null;
    return base === null || (known.rev !== null && known.rev > base) ? { ...known, sent: null } : afterApplied(known, settled, base + 1);
  }
  return settlement.status === "drop" ? { ...known, sent: null } : known;
}
