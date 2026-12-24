import type { AccountHandle } from "@/lib/device/account";
import { allRows } from "@/lib/sync/idb";
import { entryFingerprint } from "@/lib/sync/fingerprint";
import { entryMacros } from "@/lib/plan/entry-macros";
import type { LoggedFood } from "@/lib/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX_RE = /^[0-9a-f]{64}$/i;

export type DuplicateGroupRow = { id: string; localDate: string; fingerprint: string; slot: string; state: "open" | "dismissed" | "merged"; rev: number };
export type DuplicateMember = { entryId: string; at: string; name: string; itemNames: string[]; kcal: number | null; rev?: unknown };
export type OpenDuplicateGroup = { group: DuplicateGroupRow; members: DuplicateMember[] };
type EntryRow = { id: string; local_date: string; slot: string; eaten_at: string; rev?: unknown; items: { food_ref_id: string; grams: number | null; qty?: number; unit?: string }[] };

export function parseGroupRow(row: Record<string, unknown>): DuplicateGroupRow | null {
  const { id, local_date: d, fingerprint: fp, slot, state, rev } = row;
  if (typeof id !== "string" || !UUID_RE.test(id) || typeof d !== "string" || !DATE_RE.test(d.slice(0, 10))) return null;
  if (typeof fp !== "string" || !HEX_RE.test(fp) || typeof slot !== "string" || !slot) return null;
  if ((state !== "open" && state !== "dismissed" && state !== "merged") || typeof rev !== "number" || !Number.isInteger(rev) || rev < 1) return null;
  return { id: id.toLowerCase(), localDate: d.slice(0, 10), fingerprint: fp.toLowerCase(), slot, state, rev };
}
function liveEntryRow(row: Record<string, unknown>): EntryRow | null {
  const { deleted_at: del, id, local_date: d, slot, eaten_at: at, items } = row;
  if (del || typeof id !== "string" || typeof d !== "string" || typeof slot !== "string" || typeof at !== "string" || Number.isNaN(Date.parse(at)) || !Array.isArray(items) || !items.length) return null;
  const parsed: EntryRow["items"] = [];
  for (const item of items as Record<string, unknown>[]) {
    const grams = item.grams === null ? null : Number(item.grams);
    if (typeof item?.food_ref_id !== "string" || (grams !== null && !Number.isFinite(grams))) return null;
    parsed.push({ food_ref_id: item.food_ref_id, grams, qty: typeof item.qty === "number" ? item.qty : item.qty == null ? undefined : Number(item.qty), unit: typeof item.unit === "string" ? item.unit : undefined });
  }
  return { id: id.toLowerCase(), local_date: d.slice(0, 10), slot, eaten_at: at, rev: row.rev, items: parsed };
}
export const fingerprintOfRow = (r: EntryRow) => entryFingerprint({
  localDate: r.local_date, slot: r.slot, eatenAt: r.eaten_at,
  items: r.items.map((i) => ({ canonicalFoodId: i.food_ref_id, grams: i.grams, qty: i.qty, unit: i.unit })),
});
const memberOf = (e: LoggedFood): DuplicateMember => {
  const items = e.items ?? [];
  const measured = !items.length || items.some((i) => i.snapshot && Object.keys(i.snapshot).length > 0);
  return { entryId: e.id.toLowerCase(), at: e.at, name: e.name, itemNames: items.map((i) => i.name).filter(Boolean), kcal: measured ? Math.round(entryMacros(e).kcal) : null };
};
export async function openGroupsFor(date: string, groupRows: readonly Record<string, unknown>[], entryRows: readonly Record<string, unknown>[], extras: readonly LoggedFood[]): Promise<OpenDuplicateGroup[]> {
  const groups = groupRows.map(parseGroupRow).filter((g): g is DuplicateGroupRow => g !== null && g.state === "open" && g.localDate === date);
  if (!groups.length) return [];
  const cards = new Map(extras.map((e) => [e.id.toLowerCase(), e]));
  const byFp = new Map<string, EntryRow[]>();
  for (const raw of entryRows) {
    const row = liveEntryRow(raw);
    if (!row || row.local_date !== date || !cards.has(row.id)) continue;
    try { const hex = await fingerprintOfRow(row); byFp.set(hex, [...(byFp.get(hex) ?? []), row]); } catch { continue; }
  }
  return groups.flatMap((group) => {
    const rows = (byFp.get(group.fingerprint) ?? []).filter((r) => r.slot === group.slot);
    if (rows.length < 2) return [];
    return [{ group, members: rows.map((r) => ({ ...memberOf(cards.get(r.id)!), rev: r.rev })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.entryId.localeCompare(b.entryId)) }];
  }).sort((a, b) => a.group.id.localeCompare(b.group.id));
}
export async function readOpenDuplicateGroups(h: AccountHandle, date: string, extras: readonly LoggedFood[]): Promise<OpenDuplicateGroup[]> {
  const [groups, entries] = await Promise.all([allRows(h, "duplicate_groups"), allRows(h, "log_entries")]);
  return openGroupsFor(date, groups, entries, extras);
}
