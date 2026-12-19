import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { issueSourceToken } from "@/lib/server/health-tokens";
import { toBytea } from "@/lib/server/tokens";
import { trainingOpSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { runSql } from "../helpers/supabase";

export const readMigration = (name: string) => ({
  up: readFileSync(`supabase/migrations/${name}.sql`, "utf8"),
  down: readFileSync(`supabase/migrations/down/${name}.down.sql`, "utf8"),
});
export const runRolledBack = (sql: string[]) => runSql(["begin;", ...sql, "rollback;"].join("\n"));
export async function seedHealthSource(admin: SupabaseClient, userId: string, kind: string, label: string,
  extra: Record<string, unknown> = {}) {
  const issued = issueSourceToken();
  const { data, error } = await admin.from("health_sources")
    .insert({ user_id: userId, kind, device_label: label, token_hash: toBytea(issued.hash), ...extra }).select("id").single();
  if (error) throw error;
  return { id: data.id as string, token: issued.raw };
}
export function trainingClock(baseIso: string) {
  const BASE = Date.parse(baseIso);
  const at = (m: number) => new Date(BASE + m * 60_000).toISOString();
  const NOW = new Date(BASE + 24 * 3_600_000);
  const op = (type: string, m: number, rest: Record<string, unknown> = {}): TrainingOp =>
    trainingOpSchema.parse({ opId: randomUUID(), type, at: at(m), ...rest });
  const start = (m = 0): TrainingStart =>
    ({ id: randomUUID(), kind: "lift", origin: "web", tz: "America/New_York", startedAt: at(m) });
  return { BASE, NOW, at, op, start };
}
