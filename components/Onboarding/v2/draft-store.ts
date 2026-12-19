"use client";

import { currentAccountOrNull } from "@/lib/device/account";
import type { Settings } from "@/lib/types";

  const DB_NAME = "onboarding-draft-v2"; const STORE = "draft";
export const DRAFT_MAX_AGE_MS = 21 * 24 * 60 * 60 * 1000;
const heldTargetRequests = new Map<string, { id: string; key: string }>();
const draftKey = () => currentAccountOrNull()?.userId ?? null;
type OnboardingDraft = { beat: string; settings: Partial<Settings>; callsUsed?: number; targetRequest?: { id: string; key: string }; savedAt: string };

const openDb = () => new Promise<IDBDatabase>((resolve, reject) => {
  if (typeof indexedDB === "undefined") { reject(new Error("no indexedDB")); return; }
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
});

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, set: (v: T) => void) => void, fallback: T): Promise<T> {
  try {
    const db = await openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        let value = fallback;
        run(tx.objectStore(STORE), (v) => { value = v; });
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error ?? new Error("indexedDB tx failed"));
        tx.onabort = () => reject(tx.error ?? new Error("indexedDB tx aborted"));
      });
    } finally { db.close(); }
  } catch { return fallback; }
}

const isStale = (draft: OnboardingDraft, now = Date.now()) => {
  const t = Date.parse(draft.savedAt);
  return !Number.isFinite(t) || now - t > DRAFT_MAX_AGE_MS;
};

export async function saveOnboardingDraft(draft: Omit<OnboardingDraft, "savedAt">): Promise<void> {
  const key = draftKey();
  if (key === null) return;
  await withStore<void>("readwrite", (store) => {
    const read = store.get(key);
    read.onsuccess = () => {
      const targetRequest = draft.targetRequest ?? (read.result as OnboardingDraft | undefined)?.targetRequest;
      store.put({ ...draft, ...(targetRequest ? { targetRequest } : {}), savedAt: new Date().toISOString() }, key);
    };
  }, undefined);
}

const readDraft = (key: string) => withStore<OnboardingDraft | null>("readonly", (store, set) => {
  const req = store.get(key);
  req.onsuccess = () => set((req.result as OnboardingDraft | undefined) ?? null);
}, null);

/** Drops drafts older than 21 days while preserving any pending targetRequest id for retry dedupe. */
export async function loadOnboardingDraft(): Promise<OnboardingDraft | null> {
  const key = draftKey();
  if (key === null) return null;
  return withStore<OnboardingDraft | null>("readwrite", (store, set) => {
    const req = store.get(key);
    req.onsuccess = () => {
      const draft = (req.result as OnboardingDraft | undefined) ?? null;
  if (!draft) return; if (!isStale(draft)) { set(draft); return; }
  if (draft.targetRequest) store.put({ beat: "", settings: {}, targetRequest: draft.targetRequest, savedAt: draft.savedAt }, key); else store.delete(key);
    };
  }, null);
}

export const onboardingTargetRequestKey = (state: unknown, safety: unknown): string => JSON.stringify({ state, safety });

export async function onboardingTargetRequestId(requestKey: string): Promise<string> {
  const account = draftKey();
  const held = account === null ? undefined : heldTargetRequests.get(account);
  if (held?.key === requestKey) return held.id;
  const draft = await loadOnboardingDraft();
  const stored = draft?.targetRequest ?? (account === null ? undefined : (await readDraft(account))?.targetRequest);
  if (stored?.key === requestKey) { if (account !== null) heldTargetRequests.set(account, stored); return stored.id; }
  const targetRequest = { id: crypto.randomUUID(), key: requestKey };
  if (account !== null) heldTargetRequests.set(account, targetRequest);
  await saveOnboardingDraft({ beat: draft?.beat ?? "reward", settings: draft?.settings ?? {}, ...(draft?.callsUsed !== undefined ? { callsUsed: draft.callsUsed } : {}), targetRequest });
  return targetRequest.id;
}

export async function clearOnboardingDraft(): Promise<void> {
  const key = draftKey(); if (key === null) return; heldTargetRequests.delete(key); await withStore<void>("readwrite", (s) => { s.delete(key); }, undefined);
}
