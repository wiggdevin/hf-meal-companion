/**
 * Online-only client for shared activity cards (GET and POST /api/prototype/shares, the local demo).
 * Plan: docs/plans/2026-12-13-craft-spine.md. Nothing is cached or queued: every answer is read fresh,
 * checked whole with `lib/training/shares.ts` and bound to the caller's `AccountHandle`.
 */
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import {
  shareCardResponseSchema, shareFeedSchema, sharePreviewResponseSchema, sharePreviewSchema, shareManagementSchema,
  type ActivityCard, type ShareAction, type ShareChoice, type ShareDraft, type SharePreview,
} from "@/lib/training/shares";

const ENDPOINT = "/api/prototype/shares";

/**
 * `forbidden`: adult check or opt-in. `unavailable`: revoked, removed or never open to this account.
 * `changed`: not what was previewed. `busy`: limited or paused. `failed`: no answer that can be read,
 * so a write may have landed or not.
 */
export type ShareTrouble = "offline" | "forbidden" | "unavailable" | "changed" | "busy" | "failed";
export type ShareAnswer<T> = { ok: true; value: T } | { ok: false; trouble: ShareTrouble };
export type ShareFeed = { choices: ShareChoice[]; cards: ActivityCard[]; handle: string };
/** What was shown, and the one request that can share it: every retry sends the same `requestId`. */
export type ReadyShare = { draft: ShareDraft; preview: SharePreview; revision: string; requestId: string };

const BY_STATUS: Record<number, ShareTrouble> = { 403: "forbidden", 404: "unavailable", 409: "changed", 429: "busy", 503: "busy" };

/** `pick` takes what was asked for out of a readable answer, or null when the answer is about something else. */
async function ask<B, T>(h: AccountHandle, url: string, action: ShareAction | null,
  schema: { safeParse: (body: unknown) => { success: boolean; data?: B } }, pick: (body: B) => T | null,
  signal?: AbortSignal): Promise<ShareAnswer<T>> {
  if (navigator.onLine === false) return { ok: false, trouble: "offline" };
  try {
    const res = await accountFetch(h, url, { cache: "no-store", signal, ...(action && {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) }) }, { budget: "commit" });
    if (!res.ok) return { ok: false, trouble: BY_STATUS[res.status] ?? "failed" };
    const body = schema.safeParse(await accountJson<unknown>(h, res));
    const value = body.success ? pick(body.data as B) : null;
    return value === null ? { ok: false, trouble: "failed" } : { ok: true, value };
  } catch (e) {
    rethrowAccountChanged(e);
    return { ok: false, trouble: "failed" };
  }
}

/** One handle as typed ("@Name" is "name"), or null when the text is not a single handle. */
export const viewerHandle = (typed: string): string | null =>
  sharePreviewSchema.shape.viewer.safeParse(typed.trim().replace(/^@/, "").toLowerCase()).data ?? null;

const fits = (draft: ShareDraft, shown: SharePreview) =>
  shown.viewer === draft.viewer && (shown.kind === "lift") === (draft.kind === "lift");

export const readShares = (h: AccountHandle, signal?: AbortSignal): Promise<ShareAnswer<ShareFeed>> =>
  ask(h, ENDPOINT, null, shareFeedSchema, (feed: ShareFeed) => feed, signal);

export const readOwnedShares = (h: AccountHandle, signal?: AbortSignal): Promise<ShareAnswer<string[]>> =>
  ask(h, ENDPOINT + "?manage=1", null, shareManagementSchema, ({ owned }: { owned: string[] }) => owned, signal);

export const readShare = (h: AccountHandle, id: string, signal?: AbortSignal): Promise<ShareAnswer<ActivityCard>> =>
  ask(h, `${ENDPOINT}?id=${encodeURIComponent(id)}`, null, shareCardResponseSchema,
    ({ card }: { card: ActivityCard }) => (card.id === id ? card : null), signal);

/** Asks the server what the viewer would see. Shares nothing. */
export const previewShare = (h: AccountHandle, draft: ShareDraft, signal?: AbortSignal): Promise<ShareAnswer<ReadyShare>> =>
  ask(h, ENDPOINT, { action: "preview", draft }, sharePreviewResponseSchema,
    ({ preview, revision }: { preview: SharePreview; revision: string }) =>
      (fits(draft, preview) ? { draft, preview, revision, requestId: crypto.randomUUID() } : null), signal);

export const confirmShare = (h: AccountHandle, { draft, revision, requestId }: ReadyShare,
  signal?: AbortSignal): Promise<ShareAnswer<ActivityCard>> =>
  ask(h, ENDPOINT, { action: "share", draft, revision, requestId }, shareCardResponseSchema,
    ({ card }: { card: ActivityCard }) => (card.mine && fits(draft, card) ? card : null), signal);

/** Kudos, or the viewer's own routine made from the card. The answer must show that it is done. */
export const actOnShare = (h: AccountHandle, action: "kudos" | "copy", id: string,
  signal?: AbortSignal): Promise<ShareAnswer<ActivityCard>> =>
  ask(h, ENDPOINT, { action, id }, shareCardResponseSchema,
    ({ card }: { card: ActivityCard }) => (card.id === id && (action === "kudos" ? card.kudos : card.copied) ? card : null), signal);

const revoked = { safeParse: (body: unknown) => ({ success: (body as { revoked?: unknown } | null)?.revoked === true, data: true }) };
export const revokeShare = (h: AccountHandle, id: string, signal?: AbortSignal): Promise<ShareAnswer<true>> =>
  ask(h, ENDPOINT, { action: "revoke", id }, revoked, (): true => true, signal);
