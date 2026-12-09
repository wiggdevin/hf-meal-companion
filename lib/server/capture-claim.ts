/**
 * One capture per input (audit 2026-12-08 L4-1, reworked in the review of PR #297), over the
 * `capture_attempts` table (migration 20270110140000). A capture claims its input before the paid
 * model call, stores the built draft against that claim, and releases the claim when it fails
 * before a draft exists. A repeat finds the stored draft (returned again, no model call) or a
 * running claim (409). A commit marks the row saved (markDraftSaved): a repeat then gets 409, as
 * before this guard, and a second commit of that draft returns its entry (savedEntryFor). Every
 * step fails open: an error or an answer this code does not recognise
 * leaves the capture unguarded, never refused.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProposeResponse } from "@/lib/capture/types";

export type ClaimKey = { userId: string; purpose: string; inputHash: string };
export type Claim =
  | { kind: "claimed"; claimId: string }
  | { kind: "ready"; draft: ProposeResponse }
  | { kind: "running" }
  | { kind: "saved" }
  | { kind: "unguarded" };

type ClaimRow = { claimed?: unknown; state?: unknown; draft?: unknown };

const isDraft = (value: unknown): value is ProposeResponse => typeof value === "object" && value !== null
  && typeof (value as ProposeResponse).draftId === "string" && Array.isArray((value as ProposeResponse).items);

export async function claimCapture(admin: SupabaseClient, key: ClaimKey): Promise<Claim> {
  const claimId = randomUUID();
  try {
    const { data, error } = await admin.rpc("capture_attempt_claim", { p_user_id: key.userId,
      p_purpose: key.purpose, p_input_hash: key.inputHash, p_claim_id: claimId });
    if (error) throw error;
    const row = (Array.isArray(data) ? data[0] : data) as ClaimRow | null | undefined;
    if (row?.claimed === true) return { kind: "claimed", claimId };
    if (row?.claimed === false && row.state === "pending") return { kind: "running" };
    if (row?.claimed === false && row.state === "saved") return { kind: "saved" };
    if (row?.claimed === false && row.state === "ready" && isDraft(row.draft)) return { kind: "ready", draft: row.draft };
    console.error("capture claim: unrecognised answer", { user_id: key.userId });
  } catch (error) {
    console.error("capture claim failed", { user_id: key.userId, error });
  }
  return { kind: "unguarded" };
}

const byClaim = (key: ClaimKey, claimId: string) =>
  ({ user_id: key.userId, purpose: key.purpose, input_hash: key.inputHash, claim_id: claimId });

/** Frees the input for a retry. Never throws: a claim left behind goes stale after 90 s. */
export async function releaseClaim(admin: SupabaseClient, key: ClaimKey, claimId: string): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts").delete().match(byClaim(key, claimId));
    if (error) throw error;
  } catch (error) {
    console.error("capture claim release failed", { user_id: key.userId, error });
  }
}

/** Keeps the built draft for a repeat. A failed store releases the claim instead. Never throws. */
export async function storeDraft(
  admin: SupabaseClient, key: ClaimKey, claimId: string, draft: ProposeResponse,
): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts")
      .update({ state: "ready", draft, draft_id: draft.draftId, updated_at: new Date().toISOString() }).match(byClaim(key, claimId));
    if (error) throw error;
  } catch (error) {
    console.error("capture draft store failed", { user_id: key.userId, error });
    await releaseClaim(admin, key, claimId);
  }
}

/**
 * The live entry this draft was already saved as under another entry id, or null (none, a retry
 * of that same entry, a deleted entry, or a failed lookup). The entry is read as the user.
 */
export async function savedDraftEntry(
  client: SupabaseClient, admin: SupabaseClient | undefined, userId: string,
  req: { entry_id: string; draft_id?: string; base_rev?: number },
): Promise<{ id: string; rev: number } | null> {
  if (!admin || !req.draft_id || req.base_rev !== undefined) return null;
  try {
    const { data, error } = await admin.from("capture_attempts").select("entry_id")
      .match({ user_id: userId, draft_id: req.draft_id, state: "saved" }).limit(1);
    if (error) throw error;
    const id = (data as { entry_id?: unknown }[] | null)?.[0]?.entry_id;
    if (typeof id !== "string" || id === req.entry_id.toLowerCase()) return null;
    const entry = await client.from("log_entries").select("rev").eq("id", id).is("deleted_at", null)
      .maybeSingle();
    if (entry.error) throw entry.error;
    return entry.data ? { id, rev: Number(entry.data.rev) } : null;
  } catch (error) {
    console.error("capture saved lookup failed", { user_id: userId, error });
    return null;
  }
}

/** Marks a stored draft saved as this entry and drops the draft. Never throws. */
export async function markDraftSaved(
  admin: SupabaseClient, userId: string, draftId: string, entryId: string,
): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts")
      .update({ state: "saved", entry_id: entryId, draft: null })
      .match({ user_id: userId, draft_id: draftId, state: "ready" });
    if (error) throw error;
  } catch (error) {
    console.error("capture saved mark failed", { user_id: userId, error });
  }
}
