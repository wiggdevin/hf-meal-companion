// Reads account_rules_clock (absent = 0) and global evidence_clock; throws 503 on error (never returns 0 on failure).
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { HttpError } from "@/lib/server/auth";

export async function readRulesToken(client: SupabaseClient, userId: string): Promise<RulesToken> {
  const [rules, evidence] = await Promise.all([
    client.from("account_rules_clock").select("rules_rev").eq("user_id", userId).maybeSingle(),
    client.from("evidence_clock").select("evidence_rev").eq("id", 1).maybeSingle(),
  ]);
  const token = rules.error || evidence.error || !evidence.data ? null : parseRulesToken({
    rulesVersion: Number((rules.data as { rules_rev?: unknown } | null)?.rules_rev ?? 0),
    evidenceVersion: Number((evidence.data as { evidence_rev?: unknown }).evidence_rev),
  });
  if (!token) {
    throw new HttpError(503, "rules_version_unavailable", "Your food rules could not be checked right now.",
      { cause: rules.error ?? evidence.error });
  }
  return token;
}
