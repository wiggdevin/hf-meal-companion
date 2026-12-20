import "server-only";
import { adminClient } from "@/lib/server/admin";

export type FeedbackRow = { message: string; screen: string | null; appBuild: string | null };
export class FeedbackStoreError extends Error {
  constructor(public readonly code: string) {
    super(`feedback insert failed (${code})`);
    this.name = "FeedbackStoreError";
  }
}

export async function recordFeedback(userId: string, row: FeedbackRow): Promise<void> {
  const { error } = await adminClient().from("feedback").insert({
    user_id: userId, message: row.message, screen: row.screen, app_build: row.appBuild,
  });
  if (error) throw new FeedbackStoreError(error.code ?? "unknown");
}
