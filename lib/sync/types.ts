/** Sync wire types and zod schemas (contracts §3). */
import { z } from "zod";

export type Entity =
  | "user_foods" | "user_food_prefs" | "log_entries" | "log_items"
  | "water_log" | "plan_days" | "user_settings" | "gut_log" | "duplicate_groups"
  | "recipes" | "favorites_foods" | "favorites_recipes" | "favorites_meals"
  | "food_membership" | "target_profiles" | "target_proposals";

export const ENTITIES = [
  "user_foods", "user_food_prefs", "log_entries", "water_log",
  "plan_days", "user_settings", "gut_log", "duplicate_groups",
  "recipes", "favorites_foods", "favorites_recipes", "favorites_meals",
  "target_profiles", "target_proposals",
] as const satisfies readonly Entity[];

export const OP_ENTITIES = [...ENTITIES, "food_membership"] as const satisfies readonly Entity[];
export type SyncedEntity = (typeof ENTITIES)[number];

export type SyncOp = {
  op_id: string; entity: Entity; entity_id: string;
  kind: "create" | "update" | "delete" | "restore";
  base_rev: number | null; payload: Record<string, unknown>; client_ts: string;
};

type LogFlags = { flagged?: { path: string; message: string }[] };
export type OpResult =
  | ({ op_id: string; status: "applied"; rev: number; seq: number } & LogFlags)
  | { op_id: string; status: "conflict"; entity: Entity; current_rev: number; current: unknown; at?: string }
  | { op_id: string; status: "deleted"; entity: Entity; deleted_at: string }
  | ({ op_id: string; status: "gone" | "duplicate" | "unsupported" } & LogFlags)
  | { op_id: string; status: "error"; message: string; retryable?: boolean };

export type ChangeRow = {
  seq: number; entity: Entity; entity_key: string; rev: number;
  op: SyncOp["kind"]; at: string; current: Record<string, unknown> | null;
};

export type OpsRequest = { ops: SyncOp[]; local_date?: string; time_zone?: string };
export type OpsResponse = { results: OpResult[]; server_time: string; server_build?: string };
export type ChangesResponse = { changes: ChangeRow[]; next_cursor: number; has_more: boolean };

export const SyncOpSchema = z.object({
  op_id: z.uuid(),
  entity: z.enum(OP_ENTITIES),
  entity_id: z.string().min(1).max(64),
  kind: z.enum(["create", "update", "delete", "restore"]),
  base_rev: z.number().int().nonnegative().nullable(),
  payload: z.record(z.string(), z.unknown()),
  client_ts: z.iso.datetime({ offset: true }),
  user_id: z.uuid().optional(),
});

export const OpsRequestSchema = z.object({
  ops: z.array(SyncOpSchema).min(1).max(200),
  local_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  time_zone: z.string().min(1).max(64).optional().catch(undefined),
});
