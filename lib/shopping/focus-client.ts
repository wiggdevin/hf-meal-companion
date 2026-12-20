"use client";
// Per-account shopping-focus cache with monotonic start tickets (older responses never overwrite newer ones).
import { accountFetch, accountJson, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { localDate } from "@/lib/recipes-hub/put-in-meal";
import { jsonInit } from "@/lib/shopping/client-http";
import type { FocusKey, FocusState } from "@/lib/shopping/focus";

const REFRESH_MS = 60_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const held = new Map<string, { state: FocusState | null; at: number; id: string; ticket: number }>();
const tickets = new Map<string, number>();

export type FocusWriteAnswer = { actionId: string; until: string | null; previous: string | null };
export class ShoppingFocusSuperseded extends Error {
  constructor() { super("A later shopping-focus choice is in place."); this.name = "ShoppingFocusSuperseded"; }
}

export function parseFocusState(body: unknown): FocusState | null {
  if (!body || typeof body !== "object") return null;
  const row = body as { until?: unknown; keys?: unknown };
  const until = row.until === null ? null
    : typeof row.until === "string" && Number.isFinite(Date.parse(row.until)) ? row.until : undefined;
  if (until === undefined || !Array.isArray(row.keys)) return null;
  const keys: FocusKey[] = [];
  for (const entry of row.keys) {
    const k = entry as Partial<FocusKey>;
    if (typeof k?.key !== "string" || !k.key || typeof k.from !== "string" || !ISO_DAY.test(k.from)
      || typeof k.to !== "string" || !ISO_DAY.test(k.to)) return null;
    keys.push({ key: k.key, from: k.from, to: k.to });
  }
  return { until, keys };
}

const mintTicket = (userId: string) => { const next = (tickets.get(userId) ?? 0) + 1; tickets.set(userId, next); return next; };
function applyFocus(userId: string, state: FocusState | null, ticket: number, now: number): void {
  const prior = held.get(userId);
  if (prior && ticket < prior.ticket) return;
  const id = state ? JSON.stringify([state.until, state.keys]) : "none";
  held.set(userId, { state, at: now, id, ticket });
  if ((prior?.id ?? "none") !== id) globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
}
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };

export const holdShoppingFocus = (userId: string, state: FocusState | null, now = Date.now()) =>
  applyFocus(userId, state, mintTicket(userId), now);
export const heldShoppingFocus = (userId?: string): FocusState | null => { const id = userId ?? currentAccountOrNull()?.userId; return id ? held.get(id)?.state ?? null : null; };
export const forgetShoppingFocus = () => { held.clear(); tickets.clear(); };
export async function refreshShoppingFocus(h: AccountHandle, force = false): Promise<void> {
  const last = held.get(h.userId);
  if (!force && last && Date.now() - last.at < REFRESH_MS) return;
  const ticket = mintTicket(h.userId);
  try {
    const zone = deviceZone();
    const res = await accountFetch(h, `/api/shopping/focus?${new URLSearchParams({ date: localDate(), ...(zone ? { zone } : {}) })}`, { cache: "no-store" }, { budget: "prefs" });
    applyFocus(h.userId, res.ok ? parseFocusState(await accountJson<unknown>(h, res)) : null, ticket, Date.now());
  } catch { applyFocus(h.userId, null, ticket, Date.now()); }
}

export async function writeShoppingFocus(h: AccountHandle, on: boolean, days?: number): Promise<FocusWriteAnswer> {
  const ticket = mintTicket(h.userId);
  const zone = deviceZone();
  const res = await accountFetch(h, "/api/shopping/focus",
    jsonInit("POST", { on, ...(days !== undefined ? { days } : {}), date: localDate(), ...(zone ? { zone } : {}) }), { budget: "prefs" });
  if (!res.ok) throw new Error("shopping-focus request failed");
  const body = await accountJson<Partial<FocusWriteAnswer>>(h, res);
  if (typeof body?.actionId !== "string") throw new Error("shopping-focus answer was invalid");
  const until = body.until ?? null;
  applyFocus(h.userId, until === null ? null : { until, keys: [] }, ticket, Date.now());
  void refreshShoppingFocus(h, true);
  return { actionId: body.actionId, until, previous: body.previous ?? null };
}

export async function undoShoppingFocusWrite(h: AccountHandle, actionId: string): Promise<void> {
  const res = await accountFetch(h, "/api/shopping/focus/undo", jsonInit("POST", { actionId }), { budget: "prefs" });
  if (!res.ok) throw new Error("shopping-focus undo failed");
  const body = await accountJson<{ status?: unknown }>(h, res);
  await refreshShoppingFocus(h, true);
  if (body?.status === "superseded") throw new ShoppingFocusSuperseded();
  if (body?.status !== "undone") throw new Error("shopping-focus undo answer was invalid");
}
