/** Project `gut_log` mirror rows onto Today's `days[date].gut` after pull or gut-log push. */
import { GUT_STATES, type GutState } from "@/lib/coach/blocks/gut-checkin";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { allRows, deleteRow, getRow, queuedEntityIds } from "./idb";
import type { ChangeRow } from "./types";

type Row = Record<string, unknown>;
const isGutState = (value: unknown): value is GutState => GUT_STATES.some((s) => s === value);

/** Deterministic UUIDv8 from `(userId, date)` so concurrent devices update the same row. */
export async function gutRowId(userId: string, date: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gut_log:${userId}:${date}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function gutDayOf(h: AccountHandle, change: ChangeRow): Promise<string | null> {
  const row = (change.current ?? await getRow(h, "gut_log", change.entity_key)) as Row | undefined;
  return typeof row?.local_date === "string" ? row.local_date : null;
}

export async function projectGutDays(h: AccountHandle, deleted: Iterable<string> = []): Promise<number> {
  const queued = await queuedEntityIds(h, "gut_log");
  const byDay = new Map<string, Row[]>();
  for (const row of await allRows(h, "gut_log")) {
    if (typeof row.local_date === "string") byDay.set(row.local_date, [...byDay.get(row.local_date) ?? [], row]);
  }
  const want = new Map<string, GutState | null>([...deleted].map((day) => [day, null]));
  for (const [day, rows] of byDay) {
    const derived = rows.length > 1 ? await gutRowId(h.userId, day) : null;
    const keep = derived && !queued.has(derived) ? rows.filter((r) => r.id !== derived) : rows;
    if (derived && keep.length < rows.length) await deleteRow(h, "gut_log", derived);
    const live = keep.find((r) => !r.deleted_at && isGutState(r.state));
    want.set(day, live ? (live.state as GutState) : null);
  }
  const store = loadStore();
  const days = { ...store.days };
  let changed = 0;
  for (const [day, state] of want) {
    const stored = days[day];
    if ((stored?.gut ?? null) === state || (!stored && state === null)) continue;
    days[day] = { ...stored ?? { date: day }, gut: state ?? undefined, updatedAt: new Date().toISOString() };
    changed += 1;
  }
  if (changed > 0) saveStoreFor(h, { ...store, days }, { silent: true });
  return changed;
}
