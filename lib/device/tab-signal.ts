// Cross-tab account signals (`leaving` / `handover`) delivered once via BroadcastChannel + storage fallback.
export type TabSignal = { type: "leaving" | "handover"; userId: string };
export const TAB_SIGNAL_KEY = "smc:device:signal";
const CHANNEL = "smc:device";
type Envelope = TabSignal & { nonce: string; from: string };

const makeNonce = () => { try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random()}`; } };
const SELF = makeNonce();
const openChannel = () => { try { return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL); } catch { return null; } };
const safeJson = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };

function parse(value: unknown): Envelope | null {
  const v = (typeof value === "string" ? safeJson(value) : value) as Partial<Envelope> | null;
  if (!v || (v.type !== "leaving" && v.type !== "handover") || typeof v.userId !== "string" || typeof v.nonce !== "string" || typeof v.from !== "string" || v.from === SELF) return null;
  return { type: v.type, userId: v.userId, nonce: v.nonce, from: v.from };
}

export function announce(signal: TabSignal): void {
  const envelope: Envelope = { ...signal, nonce: makeNonce(), from: SELF };
  const ch = openChannel();
  if (ch) { try { ch.postMessage(envelope); } catch { /* storage carrier still fires */ } ch.close(); }
  try { localStorage.setItem(TAB_SIGNAL_KEY, JSON.stringify(envelope)); } catch { /* ignore */ }
}

export function onTabSignal(fn: (signal: TabSignal) => void): () => void {
  const seen = new Set<string>();
  const deliver = (value: unknown) => {
    const env = parse(value);
    if (!env || seen.has(env.nonce)) return;
    seen.add(env.nonce);
    fn({ type: env.type, userId: env.userId });
  };
  const ch = openChannel();
  const onMessage = (e: MessageEvent) => deliver(e.data);
  const onStorage = (e: StorageEvent) => { if (e.key === TAB_SIGNAL_KEY && e.newValue) deliver(e.newValue); };
  ch?.addEventListener("message", onMessage);
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    ch?.removeEventListener("message", onMessage);
    ch?.close();
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
