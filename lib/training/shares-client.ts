// Online-only client for private 1-to-1 shared activity cards (GET/POST /api/training/shares).
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import {
  shareCardResponseSchema, shareFeedSchema, shareManagementSchema, sharePreviewResponseSchema, sharePreviewSchema,
  type ActivityCard, type ShareAction, type ShareChoice, type ShareDraft, type SharePreview,
} from "@/lib/training/shares";

const ENDPOINT = "/api/training/shares";
const BY_STATUS: Record<number, ShareTrouble> = { 403: "forbidden", 404: "unavailable", 409: "changed", 429: "busy", 503: "busy" };

export type ShareTrouble = "offline" | "forbidden" | "unavailable" | "changed" | "busy" | "failed";
export type ShareAnswer<T> = { ok: true; value: T } | { ok: false; trouble: ShareTrouble };
export type ShareFeed = { choices: ShareChoice[]; cards: ActivityCard[]; handle: string };
export type ReadyShare = { draft: ShareDraft; preview: SharePreview; revision: string; requestId: string };

async function ask<B, T>(
  h: AccountHandle, url: string, action: ShareAction | null,
  schema: { safeParse: (body: unknown) => { success: boolean; data?: B } },
  pick: (body: B) => T | null, signal?: AbortSignal,
): Promise<ShareAnswer<T>> {
  if (navigator.onLine === false) return { ok: false, trouble: "offline" };
  try {
    const res = await accountFetch(h, url, {
      cache: "no-store", signal,
      ...(action && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) }),
    }, { budget: "commit" });
    if (!res.ok) return { ok: false, trouble: BY_STATUS[res.status] ?? "failed" };
    const body = schema.safeParse(await accountJson<unknown>(h, res));
    const value = body.success ? pick(body.data as B) : null;
    return value === null ? { ok: false, trouble: "failed" } : { ok: true, value };
  } catch (e) { rethrowAccountChanged(e); return { ok: false, trouble: "failed" }; }
}

const fits = (draft: ShareDraft, shown: SharePreview) => shown.viewer === draft.viewer && (shown.kind === "lift") === (draft.kind === "lift");
const revoked = { safeParse: (body: unknown) => ({ success: (body as { revoked?: unknown } | null)?.revoked === true, data: true }) };

export const viewerHandle = (typed: string): string | null =>
  sharePreviewSchema.shape.viewer.safeParse(typed.trim().replace(/^@/, "").toLowerCase()).data ?? null;
export const readShares = (h: AccountHandle, signal?: AbortSignal) =>
  ask(h, ENDPOINT, null, shareFeedSchema, (feed: ShareFeed) => feed, signal);
export const readOwnedShares = (h: AccountHandle, signal?: AbortSignal) =>
  ask(h, `${ENDPOINT}?manage=1`, null, shareManagementSchema, ({ owned }: { owned: string[] }) => owned, signal);
export const readShare = (h: AccountHandle, id: string, signal?: AbortSignal) =>
  ask(h, `${ENDPOINT}?id=${encodeURIComponent(id)}`, null, shareCardResponseSchema, ({ card }: { card: ActivityCard }) => (card.id === id ? card : null), signal);
export const previewShare = (h: AccountHandle, draft: ShareDraft, signal?: AbortSignal) =>
  ask(h, ENDPOINT, { action: "preview", draft }, sharePreviewResponseSchema,
    ({ preview, revision }: { preview: SharePreview; revision: string }) => (fits(draft, preview) ? { draft, preview, revision, requestId: crypto.randomUUID() } : null), signal);
export const confirmShare = (h: AccountHandle, { draft, revision, requestId }: ReadyShare, signal?: AbortSignal) =>
  ask(h, ENDPOINT, { action: "share", draft, revision, requestId }, shareCardResponseSchema,
    ({ card }: { card: ActivityCard }) => (card.mine && fits(draft, card) ? card : null), signal);
export const actOnShare = (h: AccountHandle, action: "kudos" | "copy", id: string, signal?: AbortSignal) =>
  ask(h, ENDPOINT, { action, id }, shareCardResponseSchema,
    ({ card }: { card: ActivityCard }) => (card.id === id && (action === "kudos" ? card.kudos : card.copied) ? card : null), signal);
export const revokeShare = (h: AccountHandle, id: string, signal?: AbortSignal) =>
  ask(h, ENDPOINT, { action: "revoke", id }, revoked, (): true => true, signal);
