import "server-only";
import { adminClient } from "@/lib/server/admin";

export type ClientTimingRow = {
  run_id: string; path: string; step: string; ms: number; at: string; device: string | null;
};

export async function recordClientTimings(
  userId: string, rows: readonly ClientTimingRow[],
): Promise<string | null> {
  const { error } = await adminClient().from("client_timings")
    .insert(rows.map((row) => ({ ...row, user_id: userId })));
  return error ? (error.code ?? "unknown") : null;
}
