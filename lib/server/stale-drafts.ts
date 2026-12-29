/** A stored attachment card carries the verdicts of the rules it was made under. Under other rules it claims nothing. */
import type { SupabaseClient } from "@supabase/supabase-js";

if (typeof window !== "undefined") throw new Error("lib/server/stale-drafts.ts is server-only.");

/** The account's rules revision, or null when it cannot be read. */
export async function rulesRevision(client: SupabaseClient, userId: string): Promise<number | null> {
  try {
    const { data, error } = await client.from("account_rules_clock").select("rules_rev").eq("user_id", userId).maybeSingle();
    return error ? null : Number((data as { rules_rev?: unknown } | null)?.rules_rev ?? 0);
  } catch { return null; }
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" ? v as Obj : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const pending = (calls: unknown) => list(obj(calls).blocks).some((b) => b.kind === "log_draft" && b.status === "pending");
const doubt = (food: Obj): Obj =>
  obj(food.policy).verdict === "allowed" ? { ...food, policy: { ...obj(food.policy), verdict: "unverified" } } : food;
function doubtBlock(block: Obj): Obj {
  if (block.kind !== "log_draft" || block.status !== "pending") return block;
  const draft = obj(block.draft);
  return { ...block, draft: {
    ...draft,
    ...(draft.match ? { match: doubt(obj(draft.match)) } : {}),
    ...(draft.items ? { items: list(draft.items).map((item) => ({ ...doubt(item), alternatives: list(item.alternatives).map(doubt) })) } : {}),
  } };
}

/** Stored message rows, with "allowed" withdrawn from each unlogged card made under another or unknown rules revision. */
export async function withCurrentVerdicts<T extends { tool_calls?: unknown }>(client: SupabaseClient, userId: string, rows: T[]): Promise<T[]> {
  if (!rows.some((row) => pending(row.tool_calls))) return rows;
  const current = await rulesRevision(client, userId);
  return rows.map((row) => {
    if (!pending(row.tool_calls)) return row;
    const calls = obj(row.tool_calls);
    if (current !== null && calls.rulesRev === current) return row;
    return { ...row, tool_calls: { ...calls, blocks: list(calls.blocks).map(doubtBlock) } };
  });
}
