"use client";
// Tri-state body capability probed once per account session via /api/health/daily (200 or 503 unavailable only).
import { isHealthFeatureOff } from "@/lib/health/feature-off";
import { accountFetch, onAccountReady, type AccountHandle } from "@/lib/device/account";

export type BodyCapability = "unknown" | "enabled" | "disabled";
export const BODY_CAPABILITY_KEY = "smc:body_capability";

let sessionValue: BodyCapability | null = null;
let inFlight: Promise<BodyCapability> | null = null;

function readyAccount(): Promise<AccountHandle> {
  return new Promise((resolve) => {
    let stop: (() => void) | null = null;
    let done = false;
    stop = onAccountReady((h) => { done = true; stop?.(); resolve(h); });
    if (done) stop();
  });
}

export function resetCapabilityCache(): void { sessionValue = null; inFlight = null; }
export const resetBodyCapabilityForTests = resetCapabilityCache;

export function readBodyCapability(): BodyCapability {
  if (sessionValue !== null) return sessionValue;
  if (typeof window === "undefined") return "unknown";
  try {
    const raw = globalThis.sessionStorage.getItem(BODY_CAPABILITY_KEY);
    if (raw === "enabled" || raw === "disabled") sessionValue = raw;
  } catch { /* blocked sessionStorage */ }
  return sessionValue ?? "unknown";
}

function remember(value: BodyCapability): BodyCapability {
  sessionValue = value;
  try { globalThis.sessionStorage.setItem(BODY_CAPABILITY_KEY, value); } catch { /* ignore */ }
  return value;
}

export async function probeBodyCapability(fetchFn: typeof fetch = fetch): Promise<BodyCapability> {
  if (inFlight) return inFlight;
  const probe = (async (): Promise<BodyCapability> => {
    try {
      const h = await readyAccount();
      const q = new Date().toISOString().slice(0, 10);
      const res = await accountFetch(h, `/api/health/daily?from=${q}&to=${q}`, { cache: "no-store" }, { fetchImpl: fetchFn });
      if (res.status === 200) return remember("enabled");
      return (await isHealthFeatureOff(res)) ? remember("disabled") : "unknown";
    } catch { return "unknown"; }
  })();
  inFlight = probe;
  const result = await probe;
  if (result === "unknown") inFlight = null; // allow retry on transient failures
  return result;
}
