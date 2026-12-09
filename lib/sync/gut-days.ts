/**
 * F-031: the day's `gut` on this phone (Today, the Week page and its summary read it) follows the
 * `gut_log` mirror, which holds the server's row, or this phone's newest tap while an op for it is
 * queued. It is projected after every pull and after a push that carried a check-in, so a check-in
 * from another phone, or a tap that lost a conflict, shows the state the server keeps. A day is
 * cleared only when its row was seen deleted, never because this phone has no row for it.
 */
import { GUT_STATES, type GutState } from "@/lib/coach/blocks/gut-checkin";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { allOps, allRows, deleteRow, getRow } from "./idb";
import type { ChangeRow } from "./types";

type Row = Record<string, unknown>;

const isGutState = (value: unknown): value is GutState => GUT_STATES.some((state) => state === value);

/**
 * A new day's row id: a UUID (version 8) from SHA-256 of the account and the day, the same on
 * every phone, so two phones that each log the same day write the same row.
 */
export async function gutRowId(userId: string, date: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gut_log:${userId}:${date}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The day a pulled change is about: its row's, or for a delete the mirror's before it goes. */
export async function gutDayOf(h: AccountHandle, change: ChangeRow): Promise<string | null> {
  const row = (change.current ?? await getRow(h, "gut_log", change.entity_key)) as Row | undefined;
  return typeof row?.local_date === "string" ? row.local_date : null;
}

/**
 * Bring each mirrored day's `gut` in line with its row; `deleted` are days whose row a pull removed.
 * A day the server keeps under an older id (rows from before this card) also has this phone's
 * derived row, once a push resolved it by day (app/api/sync/ops/route.ts): with nothing queued for
 * it, the derived row is dropped and the server's id is the one later taps update.
 */
export async function projectGutDays(h: AccountHandle, deleted: Iterable<string> = []): Promise<number> {
  const queued = new Set((await allOps(h)).filter((op) => op.entity === "gut_log").map((op) => op.entity_id));
  const byDay = new Map<string, Row[]>();
  for (const row of await allRows(h, "gut_log")) {
    if (typeof row.local_date === "string") byDay.set(row.local_date, [...byDay.get(row.local_date) ?? [], row]);
  }
  const want = new Map<string, GutState | null>([...deleted].map((day) => [day, null]));
  for (const [day, rows] of byDay) {
    const derived = rows.length > 1 ? await gutRowId(h.userId, day) : null;
    const keep = derived && !queued.has(derived) ? rows.filter((row) => row.id !== derived) : rows;
    if (derived && keep.length < rows.length) await deleteRow(h, "gut_log", derived);
    const live = keep.find((row) => !row.deleted_at && isGutState(row.state));
    want.set(day, live ? live.state as GutState : null);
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
