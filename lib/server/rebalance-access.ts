type AccessEnv = { REBALANCE_PANEL_USER_IDS?: string; NODE_ENV?: string; SUPABASE_URL?: string };

/** Off everywhere unless allowlisted or '*'; intentionally no dev/localhost fallback (clinical sign-off required). */
export function rebalanceAccessEnabled(userId: string, env: AccessEnv = process.env): boolean {
  const selected = (env.REBALANCE_PANEL_USER_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  return selected.includes("*") || selected.includes(userId);
}
