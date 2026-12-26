/** CAS re-seal of the stored tokens of Oura and Google Calendar under a new HEALTH_TOKEN_KEY. */
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { resealOauth } from "@/lib/server/health-tokens";
import { assertWriteTarget } from "./food-membership-audit";

export type Args = { commit: boolean; production: boolean };
export type Tally = { total: number; resealed: number; alreadyNew: number; raced: number; failed: number };
export function parseArgs(argv: readonly string[]): Args {
  const bad = argv.find((a) => a !== "--commit" && a !== "--production");
  if (bad) throw new Error(`unknown argument ${bad}`);
  return { commit: argv.includes("--commit"), production: argv.includes("--production") };
}
export const guardFlags = (a: Args): string[] => [...(a.commit ? ["--fix"] : []), ...(a.production ? ["--production"] : [])];
export function keyFromEnv(name: string, env: Record<string, string | undefined> = process.env): Buffer {
  const raw = env[name];
  if (!raw) throw new Error(`${name} not set`);
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error(`${name} must decode to 32 bytes`);
  return key;
}

export async function reseal(admin: SupabaseClient, oldKey: Buffer, newKey: Buffer, commit: boolean): Promise<Tally> {
  const tally: Tally = { total: 0, resealed: 0, alreadyNew: 0, raced: 0, failed: 0 };
  await resealTable(admin, "health_sources", "id", oldKey, newKey, commit, tally);
  await resealTable(admin, "calendar_connections", "user_id", oldKey, newKey, commit, tally);
  return tally;
}
async function resealTable(admin: SupabaseClient, table: string, key: string, oldKey: Buffer, newKey: Buffer, commit: boolean, tally: Tally): Promise<void> {
  for (let last = ""; ;) {
    const page = admin.from(table).select(`id:${key}, oauth`).not("oauth", "is", null);
    const { data, error } = await (last ? page.gt(key, last) : page).order(key).limit(200);
    // The calendar table comes with migration 20270131090000: before it there is nothing to re-seal.
    if (error?.code === "PGRST205" && table === "calendar_connections") return;
    if (error) throw new Error(`read failed: ${error.code ?? "error"}`);
    const rows = (data ?? []) as unknown as { id: string; oauth: string }[];
    if (!rows.length) return;
    for (const row of rows) {
      last = row.id; tally.total++;
      let next;
      try { next = resealOauth(row.oauth, oldKey, newKey); } catch { tally.failed++; continue; }
      if (!next.changed) { tally.alreadyNew++; continue; }
      if (!commit) { tally.resealed++; continue; }
      const { data: upd, error: err } = await admin.from(table)
        .update({ oauth: next.sealed }).eq(key, row.id).eq("oauth", row.oauth).select(key);
      if (err) tally.failed++;
      else if (Array.isArray(upd) && upd.length) tally.resealed++;
      else tally.raced++;
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  assertWriteTarget(guardFlags(args), process.env.SUPABASE_URL);
  const oldKey = keyFromEnv("OLD_HEALTH_TOKEN_KEY"), newKey = keyFromEnv("NEW_HEALTH_TOKEN_KEY");
  if (oldKey.equals(newKey)) throw new Error("old and new keys are the same");
  const tally = await reseal(adminClient(), oldKey, newKey, args.commit);
  console.log(`${args.commit ? "committed" : "dry run"}: ${JSON.stringify(tally)}`);
  if (tally.failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
