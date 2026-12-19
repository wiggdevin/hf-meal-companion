/** Best-effort duplicate-group recording for new log entries; publishes on the 2nd member. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LogCommitRequest } from "@/lib/log/contract";
import { queryData } from "@/lib/server/log-shared";
import { toBytea } from "@/lib/server/tokens";
import { entryFingerprint } from "@/lib/sync/fingerprint";

type GroupRow = { id: string; local_date: string; slot: string; state: string; rev: number };
async function publishWhenDuplicated(client: SupabaseClient, userId: string, group: GroupRow, hex: string) {
  if (group.state !== "open") return; // Keep decided groups (Keep both / Merge) untouched.
  const members = await queryData<{ entry_id: string }[] | null>(
    client.from("duplicate_group_members").select("entry_id").eq("group_id", group.id).limit(3));
  if ((members ?? []).length !== 2) return;
  const groupId = group.id.toLowerCase();
  const data = await queryData<{ status?: string } | null>(client.rpc("apply_sync_op", { p_user_id: userId, p_op: {
    op_id: crypto.randomUUID(), entity: "duplicate_groups", entity_id: groupId, kind: "update", base_rev: Number(group.rev),
    client_ts: new Date().toISOString(), payload: { id: groupId, local_date: String(group.local_date).slice(0, 10),
      fingerprint: hex, slot: group.slot, state: "open", merged_into_entry_id: null, decided_at: null } } }));
  // Conflict means another write already moved the group onto the change feed.
  if (data?.status !== "applied" && data?.status !== "conflict") throw new Error(`duplicate group publish answered ${data?.status ?? "nothing"}`);
}
export async function recordFingerprint(client: SupabaseClient, userId: string, req: LogCommitRequest): Promise<void> {
  try {
    const hex = await entryFingerprint({ localDate: req.local_date, slot: req.slot, eatenAt: req.eaten_at,
      items: req.items.map((i) => ({ canonicalFoodId: i.food_ref_id.toLowerCase(), grams: i.grams, qty: i.qty, unit: i.unit })) });
    const fingerprint = toBytea(Buffer.from(hex, "hex"));
    const group = await queryData<GroupRow | null>(
      client.from("duplicate_groups").select("id, local_date, slot, state, rev").eq("fingerprint", fingerprint).maybeSingle());
    let groupId = group?.id ?? null;
    if (!groupId) {
      const created = await client.from("duplicate_groups")
        .insert({ user_id: userId, local_date: req.local_date, fingerprint, slot: req.slot }).select("id").single();
      if (created.error || !created.data) throw created.error ?? new Error("could not open a duplicate group");
      groupId = (created.data as { id: string }).id;
    }
    const { error } = await client.from("duplicate_group_members").insert({ group_id: groupId, entry_id: req.entry_id });
    if (error) throw error;
    if (group) await publishWhenDuplicated(client, userId, group, hex);
  } catch (e) { console.error("duplicate-fingerprint recording failed", { entry_id: req.entry_id, error: e }); }
}
