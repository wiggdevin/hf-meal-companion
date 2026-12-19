/** Account-scoped localStorage cache for propose drafts (server persists nothing before commit). */
import type { ProposeResponse } from "@/lib/capture/types";
import { accountKey, currentAccountOrNull } from "@/lib/device/account";

export const DRAFT_NAME_PREFIX = "draft:";
export const DRAFT_MAX_BYTES = 65_536;
export const DUPLICATE_NO_DRAFT = "You just sent this. If you saved it, it is on Today.";
export type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
export type StoredDraft = { draft: ProposeResponse; savedAt: string; inputKey?: string };

export const draftPrefix = (): string | null => {
  const h = currentAccountOrNull();
  return h === null ? null : accountKey(h, DRAFT_NAME_PREFIX);
};

const defaultStore = (): DraftStore | null => {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
};

function read(store: DraftStore, key: string): StoredDraft | null {
  const raw = store.getItem(key);
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as StoredDraft;
    return typeof parsed?.draft?.draftId === "string" ? parsed : null;
  } catch { return null; }
}

export function saveDraft(
  draft: ProposeResponse, store: DraftStore | null = defaultStore(), now: Date = new Date(), inputKey?: string,
): "ok" | "too_large" | "unavailable" {
  const prefix = draftPrefix();
  if (store === null || prefix === null) return "unavailable";
  const body = JSON.stringify({ draft, savedAt: now.toISOString(), ...(inputKey ? { inputKey } : {}) } satisfies StoredDraft);
  if (new TextEncoder().encode(body).length > DRAFT_MAX_BYTES) return "too_large";
  try { store.setItem(prefix + draft.draftId, body); return "ok"; } catch { return "unavailable"; }
}

export const draftSaveWarning = (result: "ok" | "too_large" | "unavailable"): string | null =>
  result === "ok" ? null : result === "too_large"
    ? "That capture is too big to save here. Log it before you close this."
    : "Couldn't save this capture on your phone. Log it before you close this.";

export function loadDraft(draftId: string, store: DraftStore | null = defaultStore()): ProposeResponse | null {
  const prefix = draftPrefix();
  return store === null || prefix === null ? null : read(store, prefix + draftId)?.draft ?? null;
}

export function clearDraft(draftId: string, store: DraftStore | null = defaultStore()): void {
  const prefix = draftPrefix();
  if (store === null || prefix === null) return;
  try { store.removeItem(prefix + draftId); } catch { /* already gone */ }
}

/** Find the newest draft matching `inputKey` (never returns another capture's draft). */
export function draftForInput(inputKey: string | null, store: DraftStore | null = defaultStore()): ProposeResponse | null {
  const prefix = draftPrefix();
  if (inputKey === null || store === null || prefix === null) return null;
  let best: StoredDraft | null = null;
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key === null || !key.startsWith(prefix)) continue;
    const row = read(store, key);
    if (row && row.inputKey === inputKey && (!best || row.savedAt > best.savedAt)) best = row;
  }
  return best?.draft ?? null;
}

export async function captureInputKey(
  input: { method: "text"; text: string } | { method: string; blob: Blob },
): Promise<string | null> {
  if ("text" in input) return `text:${input.text.trim().toLowerCase()}`;
  try {
    const digest = await crypto.subtle.digest("SHA-256", await input.blob.arrayBuffer());
    return `${input.method}:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch { return null; }
}
