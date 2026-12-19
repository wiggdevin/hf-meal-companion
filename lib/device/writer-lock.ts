// Single-writer tab lock per account via Web Locks (or localStorage lease fallback) + bfcache release.
import { LOCK_GRANT_BUDGET_MS, lockManager } from "@/lib/log/web-lock";

type WriterClaim = "writer" | "elsewhere";
type LockManagerLike = { request: (name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<unknown> | unknown) => Promise<unknown> };
type Lease = { owner: string; until: number };

const [LEASE_PREFIX, WANTED_PREFIX] = ["smc:device:writer:", "smc:device:writer-wanted:"];
const [LEASE_MS, BEAT_MS, CONFIRM_MS, POLL_MS] = [6_000, 2_000, 150, 250];
const SELF = (() => { try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random()}`; } })();
const writerLockName = (userId: string) => `smc:writer:${userId}`;

let release: (() => void) | null = null;
let restoreOff: (() => void) | null = null;
let leaseFor: string | null = null;
let leaseLost = false;
let lostHandler: (() => void) | null = null;

const readJson = <T>(key: string): T | null => { try { const r = localStorage.getItem(key); return r ? (JSON.parse(r) as T) : null; } catch { return null; } };
const writeJson = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };
const leaseIsOurs = (userId: string) => readJson<Lease>(LEASE_PREFIX + userId)?.owner === SELF;
const lose = () => { if (!leaseLost) { leaseLost = true; lostHandler?.(); } };

function tryTake(userId: string, now: number): boolean {
  const lease = readJson<Lease>(LEASE_PREFIX + userId);
  const wanted = readJson<Lease>(WANTED_PREFIX + userId);
  if ((lease && lease.owner !== SELF && lease.until > now) || (wanted && wanted.owner !== SELF && wanted.until > now)) return false;
  return writeJson(LEASE_PREFIX + userId, { owner: SELF, until: now + LEASE_MS } satisfies Lease);
}

function holdLease(userId: string, onLost: () => void): void {
  const key = LEASE_PREFIX + userId;
  leaseFor = userId; leaseLost = false; lostHandler = onLost;
  const stop = () => {
    clearInterval(beat);
    if (typeof window !== "undefined") window.removeEventListener("pagehide", onHide);
    try { if (leaseIsOurs(userId)) localStorage.removeItem(key); } catch { /* expires */ }
  };
  const onHide = () => { stop(); lose(); };
  const beat = setInterval(() => { if (!writerFenceOk()) stop(); else writeJson(key, { owner: SELF, until: Date.now() + LEASE_MS } satisfies Lease); }, BEAT_MS);
  if (typeof window !== "undefined") window.addEventListener("pagehide", onHide);
  release = () => { stop(); lose(); };
}

async function claimLease(userId: string, wait: boolean, onLost: () => void): Promise<WriterClaim> {
  for (;;) {
    if (wait) writeJson(WANTED_PREFIX + userId, { owner: SELF, until: Date.now() + LEASE_MS });
    if (tryTake(userId, Date.now())) {
      await new Promise((r) => setTimeout(r, CONFIRM_MS));
      if (leaseIsOurs(userId)) {
        try { localStorage.removeItem(WANTED_PREFIX + userId); } catch { /* expires */ }
        holdLease(userId, onLost);
        return "writer";
      }
    }
    if (!wait) return "elsewhere";
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

export function writerFenceOk(): boolean {
  if (leaseFor === null) return true;
  if (leaseLost) return false;
  const lease = readJson<Lease>(LEASE_PREFIX + leaseFor);
  if (lease?.owner === SELF && lease.until > Date.now()) return true;
  lose();
  return false;
}

function watchRestore(onLost: () => void): void {
  if (typeof window === "undefined") return;
  const onShow = (e: Event) => { if ((e as PageTransitionEvent).persisted) onLost(); };
  window.addEventListener("pageshow", onShow);
  restoreOff = () => window.removeEventListener("pageshow", onShow);
}

export function claimWriter(
  userId: string, opts: { wait?: boolean; locks?: LockManagerLike | null; budgetMs?: number; onLost?: () => void } = {},
): Promise<WriterClaim> {
  const locks = opts.locks !== undefined ? opts.locks : (lockManager() as LockManagerLike | null);
  const onLost = opts.onLost ?? (() => {});
  if (!locks) {
    return claimLease(userId, opts.wait ?? false, onLost).then((claim) => { if (claim === "writer") watchRestore(onLost); return claim; });
  }
  return new Promise<WriterClaim>((resolve) => {
    let answered = false;
    const answer = (claim: WriterClaim) => { if (!answered) { answered = true; resolve(claim); } };
    const timer = opts.wait ? null : setTimeout(() => {
      console.warn("The browser is not answering about locks; this tab waits for another tab.");
      answer("elsewhere");
    }, opts.budgetMs ?? LOCK_GRANT_BUDGET_MS * 3);
    void locks.request(writerLockName(userId), opts.wait ? {} : { ifAvailable: true }, (lock) => {
      if (timer) clearTimeout(timer);
      if (!lock || answered) { if (!lock) answer("elsewhere"); return undefined; }
      watchRestore(onLost);
      answer("writer");
      return new Promise<void>((done) => { release = done; });
    }).catch(() => { if (timer) clearTimeout(timer); answer("elsewhere"); });
  });
}

export function __releaseWriter(): void {
  release?.(); release = null; restoreOff?.(); restoreOff = null;
  leaseFor = null; leaseLost = false; lostHandler = null;
}
