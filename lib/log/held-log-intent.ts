/** Device-scoped, expiring sessionStorage handoff for `/log` requests deferred through onboarding. */
import { asLogMode, asSlotId, type LogIntent } from "@/lib/log/log-intent";

const KEY = "smc:device:log-intent";
const TTL_MS = 30 * 60_000;
const storage = (): Storage | null => {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
};

export function holdLogIntent(intent: LogIntent, now: number = Date.now()): void {
  try { storage()?.setItem(KEY, JSON.stringify({ mode: intent.mode, slot: intent.slot, at: now })); } catch { /* blocked */ }
}

export function takeHeldLogIntent(now: number = Date.now()): LogIntent | null {
  const store = storage();
  let raw: string | null = null;
  try { raw = store?.getItem(KEY) ?? null; store?.removeItem(KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const held = JSON.parse(raw) as { mode?: unknown; slot?: unknown; at?: unknown };
    if (typeof held.at !== "number" || now - held.at > TTL_MS || held.at > now) return null;
    return { mode: asLogMode(typeof held.mode === "string" ? held.mode : null), slot: asSlotId(typeof held.slot === "string" ? held.slot : null) };
  } catch { return null; }
}
