/** Proposal reads and decide path: service-role approval RPC after eligibility check, CAS update for rejection. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { accountDay } from "@/lib/server/account-day";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { activeProfile } from "@/lib/server/targets";
import { rpcApproveTargetProposal } from "@/lib/server/target-writes";
import { mapTargetWriteError } from "@/lib/server/target-write-errors";
import { AdultOnlyError, paceAllowed } from "@/lib/profile/rate-eligibility";
import type { DecideRequest, DecideResponse, ProposalSummary, ProposedTargets } from "@/lib/api-types";

const PROPOSAL_COLS = "id, week_start, created_at, status, based_on_estimate_id, proposed, activity_context";

export class ProposalConflictError extends HttpError {
  constructor(public readonly current: ProposalSummary) {
    super(409, "conflict", "This proposal was already decided.");
    this.name = "ProposalConflictError";
  }
}

export const toSummary = (row: Record<string, unknown>): ProposalSummary => ({
  id: String(row.id), weekStart: String(row.week_start ?? "").slice(0, 10), createdAt: String(row.created_at),
  status: row.status as ProposalSummary["status"], basedOnEstimateId: (row.based_on_estimate_id as string | null) ?? null,
  proposed: row.proposed as ProposedTargets, activityContext: (row.activity_context as ProposalSummary["activityContext"]) ?? undefined,
});

export async function listProposals(client: SupabaseClient, userId: string, status?: ProposalSummary["status"]): Promise<ProposalSummary[]> {
  let query = client.from("target_proposals").select(PROPOSAL_COLS).eq("user_id", userId);
  if (status) query = query.eq("status", status);
  const { data, error } = await query.order("week_start", { ascending: false });
  if (error) throw error;
  return (data ?? []).map(toSummary);
}

export async function decideProposal(client: SupabaseClient, userId: string, proposalId: string, req: DecideRequest): Promise<DecideResponse> {
  if (req.decision === "approve") {
    // Held accounts approve only once the active revision is at 0 pace; minors approve nothing.
    const day = await accountDay(client, userId, { purpose: "approve proposal" });
    const eligibility = await readTargetEligibility(client, userId, day.date);
    if (eligibility.minor) throw new AdultOnlyError();
    if (!paceAllowed(eligibility)) {
      const active = await activeProfile(client, userId, day.date);
      if (active && Number(active.goal_rate_bp_week ?? 0) !== 0) {
        throw new HttpError(409, "rate_not_eligible", "Your health answers changed. A new suggestion will follow at maintenance.");
      }
    }
    const { data, error } = await rpcApproveTargetProposal(userId, proposalId);
    if (error) throw mapTargetWriteError(error);
    const r = data as { status: string; target_profile_id?: string; current?: Record<string, unknown> };
    if (r.status === "not_found") throw new HttpError(404, "not_found", "No such proposal.");
    if (r.status === "stale") throw new HttpError(409, "stale_proposal", "Your targets changed after this suggestion was made. A new one will follow.");
    if (r.status === "conflict") throw new ProposalConflictError(toSummary(r.current as Record<string, unknown>));
    return { status: "approved", targetProfileId: String(r.target_profile_id) };
  }
  const { data, error } = await client.from("target_proposals")
    .update({ status: "rejected", decided_at: new Date().toISOString(), decided_by: userId })
    .eq("user_id", userId).eq("id", proposalId).eq("status", req.expectedStatus).select(PROPOSAL_COLS).maybeSingle();
  if (error) throw error;
  if (data) return { status: "rejected", targetProfileId: null };
  // No row matched: either invisible (missing / other user) or already decided.
  const { data: current, error: readErr } = await client.from("target_proposals")
    .select(PROPOSAL_COLS).eq("user_id", userId).eq("id", proposalId).maybeSingle();
  if (readErr) throw readErr;
  if (!current) throw new HttpError(404, "not_found", "No such proposal.");
  throw new ProposalConflictError(toSummary(current));
}
