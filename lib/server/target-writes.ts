import "server-only";
// Service-role target write RPCs; authenticated cannot execute them (tests/tenancy/admin-targets.test.ts).
import { adminClient } from "@/lib/server/admin";

type Row = Record<string, unknown>;
async function call(fn: string, args: Row): Promise<{ data: unknown; error: unknown }> {
  const { data, error } = await adminClient().rpc(fn, args);
  return { data, error };
}

export const rpcWriteTargetRevisionChecked = (userId: string, row: Row, predecessor?: Row) =>
  call("write_target_revision_checked", {
    p_user_id: userId, p_row: row, ...(predecessor ? { p_predecessor: predecessor } : {}),
  });

export const rpcWriteTargetRevisionIfActiveChecked = (
  userId: string, row: Row, expectedActiveId: string | null, expectedSettingsRev: number | null,
) => call("write_target_revision_if_active_checked", {
  p_user_id: userId, p_row: row, p_expected_id: expectedActiveId, p_expected_settings_rev: expectedSettingsRev,
});

export const rpcWriteTargetRevisionOverChecked = (
  userId: string, row: Row, expectedActiveId: string | null, predecessor?: Row,
) => call("write_target_revision_over_checked", {
  p_user_id: userId, p_row: row, p_expected_id: expectedActiveId, ...(predecessor ? { p_predecessor: predecessor } : {}),
});

export const rpcApproveTargetProposal = (userId: string, proposalId: string) =>
  call("approve_target_proposal", { p_user_id: userId, p_proposal_id: proposalId });
