import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { isMissingFunction, isMissingSchemaOrTable } from "@/lib/server/query-helpers";
import { parseUuid } from "@/lib/server/validate";
import { sharePreviewSchema, type SharePreview } from "@/lib/training/shares";

const SCHEMA = "social";
const TABLE = "activity_shares";
const COLUMNS = "id, owner_id, viewer_id, source_kind, source_id, revision, preview, kudos, copied";
export type ShareRow = {
  id: string; owner_id: string; viewer_id: string; source_kind: "lift" | "track";
  source_id: string; revision: string; preview: SharePreview; kudos: boolean; copied: boolean;
};
const uuidSchema = z.uuid().transform((v) => v.toLowerCase());
const base = z.object({ id: uuidSchema, owner_id: uuidSchema, viewer_id: uuidSchema, source_kind: z.enum(["lift", "track"]),
  source_id: uuidSchema, revision: z.string().regex(/^[a-f0-9]{64}$/), preview: sharePreviewSchema });
const valid = (v: { owner_id: string; viewer_id: string; source_kind: "lift" | "track"; preview: SharePreview }) =>
  v.owner_id !== v.viewer_id && ((v.source_kind === "lift" && v.preview.kind === "lift") || (v.source_kind === "track" && (v.preview.kind === "run" || v.preview.kind === "ride")));
const saveSchema = base.strict().refine(valid, "invalid share").refine((v) => v.preview.exercises.every((n) => !/[\0\p{Cs}]/u.test(n)), "unsupported character");
const rowSchema = base.extend({ kudos: z.boolean(), copied: z.boolean() }).refine(valid, "invalid share");
const RPC_ERRORS: Record<string, readonly [number, string, string]> = {
  not_found: [404, "not_found", "Share not found."],
  share_revoked: [409, "share_revoked", "This share was revoked and cannot be restored."],
  share_conflict: [409, "share_conflict", "This request id was already used for another share."],
  already_shared: [409, "already_shared", "This activity is already shared with this person."],
  copy_not_supported: [409, "copy_not_supported", "Only shared lifts can be copied to routines."],
  no_exercises: [409, "no_exercises", "This shared lift has no exercises to copy."],
  copy_conflict: [409, "copy_conflict", "Could not create a routine copy. Try again."],
};
function handleDbError(what: string, error: { code?: string; message?: string }): never {
  const code = error.code ?? ""; const msg = error.message ?? "";
  if (isMissingSchemaOrTable(error) || isMissingFunction(error)) throw new HttpError(503, "unavailable", "Shared activities are not available yet.");
  if (code === "P0001" && Object.prototype.hasOwnProperty.call(RPC_ERRORS, msg)) throw new HttpError(...RPC_ERRORS[msg]);
  if (code === "23505") throw new HttpError(409, "share_conflict", "A conflicting share already exists.");
  if (code === "23503") throw new HttpError(404, "not_found", "Share participant not found.");
  if (code === "42501") throw new HttpError(403, "forbidden", "Access denied.");
  if (code === "22023" || code === "22P02" || code === "23514") throw new HttpError(400, "bad_request", "Share does not match the expected shape.");
  throw new Error(`${what}: database error (${code || "unknown"})`);
}
function fromStoredRow(raw: unknown): ShareRow {
  const parsed = rowSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  console.error("activity_shares row unreadable:", JSON.stringify({ at: parsed.error.issues.slice(0, 5).map((i) => i.path.join(".")) }));
  throw new HttpError(409, "share_unreadable", "A shared activity could not be read.");
}
function fromRpcRow(data: unknown, what: string): ShareRow {
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== "object") throw new Error(`${what}: missing result`);
  return fromStoredRow({ id: r.out_id, owner_id: r.out_owner_id, viewer_id: r.out_viewer_id, source_kind: r.out_source_kind,
    source_id: r.out_source_id, revision: r.out_revision, preview: r.out_preview, kudos: r.out_kudos, copied: r.out_copied });
}
const cleanUuid = (v: string, label: string) => parseUuid(v, label).toLowerCase();
export async function saveShare(admin: SupabaseClient, row: Omit<ShareRow, "kudos" | "copied">): Promise<ShareRow> {
  const parsed = saveSchema.safeParse(row);
  if (!parsed.success) throw new HttpError(400, "bad_request", "Share does not match the expected shape.");
  const c = parsed.data;
  const { data, error } = await admin.schema(SCHEMA).rpc("save_activity_share", {
    p_id: c.id, p_owner_id: c.owner_id, p_viewer_id: c.viewer_id, p_source_kind: c.source_kind, p_source_id: c.source_id, p_revision: c.revision, p_preview: c.preview });
  if (error) handleDbError("activity_shares save", error);
  return fromRpcRow(data, "activity_shares save");
}
export async function ownedShareIds(admin: SupabaseClient, userId: string): Promise<string[]> {
  const owner = cleanUuid(userId, "userId");
  return (await fetchAllRows<{ id: string }>(async (from, to) => {
    const { data, error } = await admin.schema(SCHEMA).from(TABLE).select("id").eq("owner_id", owner).is("revoked_at", null)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
    if (error) handleDbError("activity_shares owned", error);
    return { data: data ?? [], error: null };
  })).map((r) => r.id);
}
export async function listShares(admin: SupabaseClient, userId: string): Promise<ShareRow[]> {
  const uid = cleanUuid(userId, "userId");
  const { data, error } = await admin.schema(SCHEMA).from(TABLE).select(COLUMNS).is("revoked_at", null)
    .or(`owner_id.eq.${uid},viewer_id.eq.${uid}`).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(30);
  if (error) handleDbError("activity_shares list", error);
  return (data ?? []).map(fromStoredRow);
}
export async function readShare(admin: SupabaseClient, userId: string, id: string): Promise<ShareRow> {
  const uid = cleanUuid(userId, "userId");
  const { data, error } = await admin.schema(SCHEMA).from(TABLE).select(COLUMNS).eq("id", cleanUuid(id, "id")).is("revoked_at", null)
    .or(`owner_id.eq.${uid},viewer_id.eq.${uid}`).maybeSingle();
  if (error) handleDbError("activity_shares read", error);
  if (!data) throw new HttpError(404, "not_found", "Share not found.");
  return fromStoredRow(data);
}
export async function revokeShare(admin: SupabaseClient, userId: string, id: string): Promise<void> {
  const { error } = await admin.schema(SCHEMA).rpc("revoke_activity_share", { p_user_id: cleanUuid(userId, "userId"), p_id: cleanUuid(id, "id") });
  if (error) handleDbError("activity_shares revoke", error);
}
export async function reactToShare(admin: SupabaseClient, userId: string, id: string, action: "copy" | "kudos"): Promise<ShareRow> {
  const parsedAction = z.enum(["copy", "kudos"]).safeParse(action);
  if (!parsedAction.success) throw new HttpError(400, "bad_request", "Invalid share reaction.");
  const { data, error } = await admin.schema(SCHEMA).rpc("react_activity_share",
    { p_user_id: cleanUuid(userId, "userId"), p_id: cleanUuid(id, "id"), p_action: parsedAction.data });
  if (error) handleDbError("activity_shares react", error);
  return fromRpcRow(data, "activity_shares react");
}
