/** Fail-open capture deduplication guard backed by `capture_attempts`. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProposeResponse } from "@/lib/capture/types";
import type { VerdictStamp } from "@/lib/server/rules-clock";

export type ClaimKey = { userId: string; purpose: string; inputHash: string };
/** `facts`: the food evidence and the code it was judged under. `read`: what the model read, to judge it again without the model. */
export type KeptDraft = { draft: ProposeResponse; rulesVersion: number | null; facts: unknown; read: unknown };
export type Claim =
  | { kind: "claimed"; claimId: string } | ({ kind: "ready" } & KeptDraft)
  | { kind: "running" } | { kind: "saved" } | { kind: "unguarded" };

const isDraft = (v: unknown): v is ProposeResponse =>
  typeof v === "object" && v !== null && typeof (v as ProposeResponse).draftId === "string" && Array.isArray((v as ProposeResponse).items);
const byClaim = (key: ClaimKey, claimId: string) =>
  ({ user_id: key.userId, purpose: key.purpose, input_hash: key.inputHash, claim_id: claimId });
export async function claimCapture(admin: SupabaseClient, key: ClaimKey): Promise<Claim> {
  const claimId = randomUUID();
  try {
    const { data, error } = await admin.rpc("capture_attempt_claim", {
      p_user_id: key.userId, p_purpose: key.purpose, p_input_hash: key.inputHash, p_claim_id: claimId,
    });
    if (error) throw error;
    const row = (Array.isArray(data) ? data[0] : data) as { claimed?: unknown; state?: unknown; draft?: unknown } | null;
    if (row?.claimed === true) return { kind: "claimed", claimId };
    if (row?.claimed === false && row.state === "pending") return { kind: "running" };
    if (row?.claimed === false && row.state === "saved") return { kind: "saved" };
    if (row?.claimed === false && row.state === "ready" && isDraft(row.draft)) {
      const { rulesVersion, facts, read, ...draft } = row.draft as ProposeResponse & Partial<Omit<KeptDraft, "draft">>;
      return { kind: "ready", draft, rulesVersion: rulesVersion ?? null, facts, read };
    }
    console.error("capture claim: unrecognised answer", { user_id: key.userId });
  } catch (error) { console.error("capture claim failed", { user_id: key.userId, error }); }
  return { kind: "unguarded" };
}
/** Claims the input again when its kept draft was judged under other food rules: that verdict is never shown again. */
export async function claimUnderRules(admin: SupabaseClient, key: ClaimKey, rules: Promise<number | null>): Promise<Claim> {
  const [first, rulesVersion] = await Promise.all([claimCapture(admin, key), rules]);
  const old = (claim: Claim) => claim.kind === "ready" && (rulesVersion === null || claim.rulesVersion !== rulesVersion);
  if (first.kind !== "ready" || !old(first)) return first;
  const { error } = await admin.from("capture_attempts").delete()
    .match({ user_id: key.userId, purpose: key.purpose, input_hash: key.inputHash, state: "ready", draft_id: first.draft.draftId });
  if (error) console.error("capture draft drop failed", { user_id: key.userId, error });
  const again = await claimCapture(admin, key);
  return old(again) ? { kind: "unguarded" } : again;
}
export async function releaseClaim(admin: SupabaseClient, key: ClaimKey, claimId: string): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts").delete().match(byClaim(key, claimId));
    if (error) throw error;
  } catch (error) { console.error("capture claim release failed", { user_id: key.userId, error }); }
}
export async function storeDraft(admin: SupabaseClient, key: ClaimKey, claimId: string, draft: ProposeResponse,
  stamp: VerdictStamp | null, read: unknown): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts")
      .update({ state: "ready", draft: { ...draft, rulesVersion: stamp?.rulesVersion ?? null, facts: stamp?.facts ?? null, read }, draft_id: draft.draftId, updated_at: new Date().toISOString() }).match(byClaim(key, claimId));
    if (error) throw error;
  } catch (error) { console.error("capture draft store failed", { user_id: key.userId, error }); await releaseClaim(admin, key, claimId); }
}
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
    const entry = await client.from("log_entries").select("rev").eq("id", id).is("deleted_at", null).maybeSingle();
    if (entry.error) throw entry.error;
    return entry.data ? { id, rev: Number(entry.data.rev) } : null;
  } catch (error) { console.error("capture saved lookup failed", { user_id: userId, error }); return null; }
}
export async function markDraftSaved(admin: SupabaseClient, userId: string, draftId: string, entryId: string): Promise<void> {
  try {
    const { error } = await admin.from("capture_attempts").update({ state: "saved", entry_id: entryId, draft: null })
      .match({ user_id: userId, draft_id: draftId, state: "ready" });
    if (error) throw error;
  } catch (error) { console.error("capture saved mark failed", { user_id: userId, error }); }
}
