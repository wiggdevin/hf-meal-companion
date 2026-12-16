/**
 * Service-role storage for JADOS private 1-to-1 activity shares.
 *
 * Stored in `social.activity_shares` (`supabase/migrations/20270123090000_jados_activity_shares.sql`).
 * Every read and write uses the caller-supplied `service_role` Supabase client with explicit
 * participant scoping and `service_role`-only SQL functions in the `social` schema.
 *
 * No public API, no raw tracks, no `adminClient()` factory, and no PII in error messages.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { parseUuid } from "@/lib/server/validate";
import { sharePreviewSchema, type SharePreview } from "@/lib/training/shares";

const SCHEMA = "social";
const TABLE = "activity_shares";
const MAX_SHARES = 30;
const COLUMNS = "id, owner_id, viewer_id, source_kind, source_id, revision, preview, kudos, copied";

export type ShareRow = {
  id: string;
  owner_id: string;
  viewer_id: string;
  source_kind: "lift" | "track";
  source_id: string;
  revision: string;
  preview: SharePreview;
  kudos: boolean;
  copied: boolean;
};

const uuidSchema = z.uuid().transform((v) => v.toLowerCase());
const sourceKindSchema = z.enum(["lift", "track"]);
const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
const reactionSchema = z.enum(["copy", "kudos"]);

/** Postgres rejects NUL bytes and unpaired UTF-16 surrogates in text/jsonb values. */
function hasSafeExercises(exercises: readonly string[]): boolean {
  return exercises.every((name) => !/[\0\p{Cs}]/u.test(name));
}

function kindMatchesPreview(
  sourceKind: "lift" | "track",
  previewKind: SharePreview["kind"],
): boolean {
  return (
    (sourceKind === "lift" && previewKind === "lift")
    || (sourceKind === "track" && (previewKind === "run" || previewKind === "ride"))
  );
}

const saveShareInputSchema = z
  .object({
    id: uuidSchema,
    owner_id: uuidSchema,
    viewer_id: uuidSchema,
    source_kind: sourceKindSchema,
    source_id: uuidSchema,
    revision: revisionSchema,
    preview: sharePreviewSchema,
  })
  .strict()
  .refine((v) => v.owner_id !== v.viewer_id, "owner and viewer must differ")
  .refine((v) => kindMatchesPreview(v.source_kind, v.preview.kind), "preview kind must match source_kind")
  .refine((v) => hasSafeExercises(v.preview.exercises), "unsupported character");

const storedShareRowSchema = z
  .object({
    id: uuidSchema,
    owner_id: uuidSchema,
    viewer_id: uuidSchema,
    source_kind: sourceKindSchema,
    source_id: uuidSchema,
    revision: revisionSchema,
    preview: sharePreviewSchema,
    kudos: z.boolean(),
    copied: z.boolean(),
  })
  .refine((v) => v.owner_id !== v.viewer_id, "owner and viewer must differ")
  .refine((v) => kindMatchesPreview(v.source_kind, v.preview.kind), "preview kind must match source_kind");

type RawRpcShareRow = {
  out_id: unknown;
  out_owner_id: unknown;
  out_viewer_id: unknown;
  out_source_kind: unknown;
  out_source_id: unknown;
  out_revision: unknown;
  out_preview: unknown;
  out_kudos: unknown;
  out_copied: unknown;
};

const RPC_DOMAIN_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  not_found: {
    status: 404,
    code: "not_found",
    message: "Share not found.",
  },
  share_revoked: {
    status: 409,
    code: "share_revoked",
    message: "This share was revoked and cannot be restored.",
  },
  share_conflict: {
    status: 409,
    code: "share_conflict",
    message: "This request id was already used for another share.",
  },
  already_shared: {
    status: 409,
    code: "already_shared",
    message: "This activity is already shared with this person.",
  },
  copy_not_supported: {
    status: 409,
    code: "copy_not_supported",
    message: "Only shared lifts can be copied to routines.",
  },
  no_exercises: {
    status: 409,
    code: "no_exercises",
    message: "This shared lift has no exercises to copy.",
  },
  copy_conflict: {
    status: 409,
    code: "copy_conflict",
    message: "Could not create a routine copy. Try again.",
  },
};

/** Maps DB/RPC failures without ever echoing handles, UUIDs, exercises, or geometry. */
function handleDbError(what: string, error: { code?: string; message?: string }): never {
  const code = error.code ?? "";
  const message = error.message ?? "";

  if (
    code === "42P01"
    || code === "PGRST205"
    || code === "42883"
    || code === "PGRST202"
    || code === "3F000"
    || code === "PGRST106"
  ) {
    throw new HttpError(503, "unavailable", "Shared activities are not available yet.");
  }
  if (code === "P0001" && Object.prototype.hasOwnProperty.call(RPC_DOMAIN_ERRORS, message)) {
    const mapped = RPC_DOMAIN_ERRORS[message];
    throw new HttpError(mapped.status, mapped.code, mapped.message);
  }
  if (code === "23505") {
    throw new HttpError(409, "share_conflict", "A conflicting share already exists.");
  }
  if (code === "23503") {
    throw new HttpError(404, "not_found", "Share participant not found.");
  }
  if (code === "42501") {
    throw new HttpError(403, "forbidden", "Access denied.");
  }
  if (code === "22023" || code === "22P02" || code === "23514") {
    throw new HttpError(400, "bad_request", "Share does not match the expected shape.");
  }

  throw new Error(`${what}: database error (${code || "unknown"})`);
}

function fromStoredRow(raw: unknown): ShareRow {
  const parsed = storedShareRowSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  console.error(
    "activity_shares row unreadable:",
    JSON.stringify({
      at: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
    }),
  );
  throw new HttpError(409, "share_unreadable", "A shared activity could not be read.");
}

function fromRpcRow(data: unknown, what: string): ShareRow {
  const row = (Array.isArray(data) ? data[0] : data) as RawRpcShareRow | null | undefined;
  if (!row || typeof row !== "object") {
    throw new Error(`${what}: missing result`);
  }
  return fromStoredRow({
    id: row.out_id,
    owner_id: row.out_owner_id,
    viewer_id: row.out_viewer_id,
    source_kind: row.out_source_kind,
    source_id: row.out_source_id,
    revision: row.out_revision,
    preview: row.out_preview,
    kudos: row.out_kudos,
    copied: row.out_copied,
  });
}

/**
 * Atomically saves one live share card keyed by caller requestId (`row.id`).
 * Concurrent identical replays converge; same `id` with changed data or after revocation fails
 * with 409 without reviving; a new `id` after revocation is allowed.
 */
export async function saveShare(
  admin: SupabaseClient,
  row: Omit<ShareRow, "kudos" | "copied">,
): Promise<ShareRow> {
  const parsed = saveShareInputSchema.safeParse(row);
  if (!parsed.success) {
    throw new HttpError(400, "bad_request", "Share does not match the expected shape.");
  }
  const clean = parsed.data;

  const { data, error } = await admin.schema(SCHEMA).rpc("save_activity_share", {
    p_id: clean.id,
    p_owner_id: clean.owner_id,
    p_viewer_id: clean.viewer_id,
    p_source_kind: clean.source_kind,
    p_source_id: clean.source_id,
    p_revision: clean.revision,
    p_preview: clean.preview,
  });

  if (error) handleDbError("activity_shares save", error);
  return fromRpcRow(data, "activity_shares save");
}

/** Never lose the owner's ability to withdraw older or inaccessible cards. No recipient or content. */
export async function ownedShareIds(admin: SupabaseClient, userId: string): Promise<string[]> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const rows = await fetchAllRows<{ id: string }>(async (from, to) => {
    const { data, error } = await admin
      .schema(SCHEMA)
      .from(TABLE)
      .select("id")
      .eq("owner_id", cleanUserId)
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (error) handleDbError("activity_shares owned", error);
    return { data: data as { id: string }[] | null, error: null };
  });
  return rows.map((row) => row.id);
}

/** Lists the newest 30 active shares owned by or received by `userId`. */
export async function listShares(
  admin: SupabaseClient,
  userId: string,
): Promise<ShareRow[]> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();

  const { data, error } = await admin
    .schema(SCHEMA)
    .from(TABLE)
    .select(COLUMNS)
    .is("revoked_at", null)
    .or(`owner_id.eq.${cleanUserId},viewer_id.eq.${cleanUserId}`)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MAX_SHARES);

  if (error) handleDbError("activity_shares list", error);
  return (data ?? []).map((row) => fromStoredRow(row));
}

/** Reads one active share scoped to a participant (`owner_id` or `viewer_id`), else 404. */
export async function readShare(
  admin: SupabaseClient,
  userId: string,
  id: string,
): Promise<ShareRow> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const cleanId = parseUuid(id, "id").toLowerCase();

  const { data, error } = await admin
    .schema(SCHEMA)
    .from(TABLE)
    .select(COLUMNS)
    .eq("id", cleanId)
    .is("revoked_at", null)
    .or(`owner_id.eq.${cleanUserId},viewer_id.eq.${cleanUserId}`)
    .maybeSingle();

  if (error) handleDbError("activity_shares read", error);
  if (!data) throw new HttpError(404, "not_found", "Share not found.");
  return fromStoredRow(data);
}

/** Owner-only idempotent revocation of a share card. */
export async function revokeShare(
  admin: SupabaseClient,
  userId: string,
  id: string,
): Promise<void> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const cleanId = parseUuid(id, "id").toLowerCase();

  const { error } = await admin.schema(SCHEMA).rpc("revoke_activity_share", {
    p_user_id: cleanUserId,
    p_id: cleanId,
  });

  if (error) handleDbError("activity_shares revoke", error);
}

/**
 * Viewer-only atomic reaction (`kudos` or `copy`) on an active share.
 * Locks the active share row; `kudos` is idempotent; `copy` copies sanitized lift exercises into
 * `public.training_routines` under a fresh independent UUID at `rev = 1` without overwriting,
 * and refuses route (`track`) shares.
 */
export async function reactToShare(
  admin: SupabaseClient,
  userId: string,
  id: string,
  action: "copy" | "kudos",
): Promise<ShareRow> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const cleanId = parseUuid(id, "id").toLowerCase();
  const parsedAction = reactionSchema.safeParse(action);
  if (!parsedAction.success) {
    throw new HttpError(400, "bad_request", "Invalid share reaction.");
  }

  const { data, error } = await admin.schema(SCHEMA).rpc("react_activity_share", {
    p_user_id: cleanUserId,
    p_id: cleanId,
    p_action: parsedAction.data,
  });

  if (error) handleDbError("activity_shares react", error);
  return fromRpcRow(data, "activity_shares react");
}
