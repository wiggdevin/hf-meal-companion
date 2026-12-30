/** Pure `/log` deep-link parsing, redirect building, and feature-flag fallback. */
import type { CaptureMethod } from "@/lib/capture/flags";
import { SLOT_IDS } from "@/lib/coach/types";
import type { SlotId } from "@/lib/types";

export const LOG_MODES = ["voice", "photo", "label", "barcode", "text"] as const;
export type LogMode = (typeof LOG_MODES)[number];
export type LogIntent = { mode: LogMode | null; slot: SlotId | null; query?: string };
export type LogOpen = { kind: "capture"; method: CaptureMethod } | { kind: "scan" } | { kind: "sheet" };

const first = (v: string | string[] | undefined | null) => (Array.isArray(v) ? v[0] : v ?? undefined);
export const asLogMode = (v: string | null | undefined): LogMode | null =>
  (LOG_MODES as readonly string[]).includes(v ?? "") ? (v as LogMode) : null;
export const asSlotId = (v: string | null | undefined): SlotId | null =>
  (SLOT_IDS as readonly string[]).includes(v ?? "") ? (v as SlotId) : null;

export function logRedirectPath(params: Record<string, string | string[] | undefined>): string {
  const mode = asLogMode(first(params.mode));
  const slot = asSlotId(first(params.slot));
  const query = new URLSearchParams({ log: mode ?? "open" });
  if (slot) query.set("slot", slot);
  return `/?${query.toString()}`;
}

export function parseLogIntent(search: string, pathname = "/"): LogIntent | null {
  const query = new URLSearchParams(search);
  if (pathname !== "/log" && !query.has("log")) return null;
  const typed = query.get("q")?.trim().slice(0, 60);
  return { mode: asLogMode(query.get(pathname === "/log" ? "mode" : "log")), slot: asSlotId(query.get("slot")),
    ...(typed ? { query: typed } : {}) };
}

export function withoutLogIntent(search: string, pathname = "/"): { pathname: string; search: string } {
  const query = new URLSearchParams(search);
  for (const name of pathname === "/log" ? ["mode", "slot", "q"] : ["log", "slot", "q"]) query.delete(name);
  const rest = query.toString();
  return { pathname: pathname === "/log" ? "/" : pathname, search: rest ? `?${rest}` : "" };
}

export const slotOnDay = (slot: SlotId | null, daySlots: readonly { slot: SlotId }[]): SlotId | null =>
  slot && daySlots.some((item) => item.slot === slot) ? slot : null;

export function resolveLogIntent(mode: LogMode | null, enabled: { methods: readonly CaptureMethod[]; scan: boolean }): LogOpen {
  if (mode === "barcode") return enabled.scan ? { kind: "scan" } : { kind: "sheet" };
  if (!mode) return { kind: "sheet" };
  if (enabled.methods.includes(mode)) return { kind: "capture", method: mode };
  return mode === "voice" && enabled.methods.includes("text") ? { kind: "capture", method: "text" } : { kind: "sheet" };
}
