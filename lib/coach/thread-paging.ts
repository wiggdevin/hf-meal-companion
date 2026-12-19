// Clamps paging cursor into int4 (coach_messages.seq); invalid/absent starts from newest.
export const SEQ_MAX = 2_147_483_647;
export function seqCeiling(raw: string | null): number {
  const parsed = Number(raw);
  return raw === null || raw === "" || !Number.isFinite(parsed) || parsed <= 0 ? SEQ_MAX : Math.min(Math.floor(parsed), SEQ_MAX);
}
