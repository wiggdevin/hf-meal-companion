import "server-only";
// Takes in what a person writes under "Send feedback". The words are stored once, in `feedback`, and stay there.
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { FeedbackStoreError, recordFeedback, type FeedbackRow } from "@/lib/server/feedback";
import { classifyForIntake } from "@/lib/server/support/classify";

/**
 * Stores the message, and with membership on also a support case beside it, both or neither.
 * With membership off this is `recordFeedback` and nothing else: no rule runs and no new table is touched.
 * `userId` must come from the session. Throws FeedbackStoreError, which carries the database's code only:
 * its message and details can quote the row.
 */
export async function receiveMessage(userId: string, row: FeedbackRow): Promise<void> {
  if (!membershipEnabled()) return recordFeedback(userId, row);
  const { category, priority } = classifyForIntake(row.message);
  const { error } = await adminClient().rpc("support_receive", {
    p_user_id: userId, p_message: row.message, p_screen: row.screen, p_app_build: row.appBuild,
    p_category: category, p_priority: priority,
  });
  if (error) throw new FeedbackStoreError(error.code || "unknown");
}
