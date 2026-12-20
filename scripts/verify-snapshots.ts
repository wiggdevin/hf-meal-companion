/** Inspect or --repair USDA log_item snapshots via apply_sync_op (CLI service-role tool). */
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { formatAmount } from "@/lib/nutrients/format";
import { isNutrientCode } from "@/lib/nutrients/codes";
import { snapshotValue, type Snapshot } from "@/lib/nutrients/snapshot";

type Item = {
  id: string; seq: number; grams: number | null; unit: string; qty: number; food_ref_id: string;
  food_revision_id: number | null; snapshot: Snapshot; portion_id: number | null; was_edited: boolean; confidence: number | null;
};
type Entry = {
  id: string; local_date: string; eaten_at: string; slot: string; rev: number;
  tz: string; note: string | null; method: string; log_items: Item[];
};
const SELECT = "id, local_date, eaten_at, slot, rev, tz, note, method, log_items("
  + "id, seq, qty, unit, grams, food_ref_id, food_revision_id, snapshot, portion_id, was_edited, confidence)";

async function entriesBetween(userId: string, from: string, to: string): Promise<Entry[]> {
  const { data, error } = await adminClient().from("log_entries").select(SELECT)
    .eq("user_id", userId).is("deleted_at", null).gte("local_date", from).lte("local_date", to)
    .order("local_date", { ascending: true }).order("eaten_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as Entry[];
}

function printEntry(e: Entry): void {
  console.log(`\n${e.local_date} ${e.slot} (${e.id}, rev ${e.rev})`);
  for (const i of [...e.log_items].sort((a, b) => a.seq - b.seq)) {
    const codes = Object.keys(i.snapshot).filter(isNutrientCode);
    const first = codes.length ? snapshotValue(i.snapshot, codes[0]) : undefined;
    console.log(`  #${i.seq} ${i.grams === null ? "mass unknown" : `${i.grams} g`} (${i.qty} ${i.unit}) `
      + `ref=${i.food_ref_id} revision=${i.food_revision_id ?? "-"} source=${first?.source ?? "-"}@${first?.source_version ?? "-"}`);
    for (const code of codes) {
      const v = snapshotValue(i.snapshot, code)!;
      const per100 = v.amount === null || i.grams === null || !(i.grams > 0) ? null
        : Math.round((v.amount / i.grams) * 100 * 1e4) / 1e4;
      console.log(`     ${code.padEnd(18)} ${formatAmount(code, v.amount, v.unit).padStart(14)}   per 100 g: ${per100 ?? "—"}`);
    }
  }
}

async function repair(userId: string, e: Entry): Promise<void> {
  const op = {
    op_id: randomUUID(), entity: "log_entries", entity_id: e.id, kind: "update", base_rev: e.rev, client_ts: new Date().toISOString(),
    payload: {
      eaten_at: e.eaten_at, local_date: e.local_date, slot: e.slot, tz: e.tz, note: e.note, method: e.method,
      recompute_snapshots: true, items: e.log_items.map(({ snapshot: _s, ...rest }) => ({ ...rest, snapshot: null })),
    },
  };
  const { data, error } = await adminClient().rpc("apply_sync_op", { p_user_id: userId, p_op: op });
  if (error) throw error;
  console.log(`  repaired ${e.id}: ${(data as { status: string }).status}`);
}

async function main(): Promise<void> {
  const [flag, userId, ...rest] = process.argv.slice(2);
  if (flag !== "--user-id" || !userId || !rest[0]) throw new Error("usage: --user-id <uuid> <local_date> | --repair <from> <to>");
  if (rest[0] === "--repair") {
    if (!rest[1] || !rest[2]) throw new Error("usage: --user-id <uuid> --repair <from> <to>");
    const entries = await entriesBetween(userId, rest[1], rest[2]);
    console.log(`repairing ${entries.length} entries in ${rest[1]}..${rest[2]}`);
    for (const entry of entries) await repair(userId, entry);
  } else {
    const entries = await entriesBetween(userId, rest[0], rest[0]);
    if (!entries.length) console.log(`no entries on ${rest[0]}`);
    for (const entry of entries) printEntry(entry);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
