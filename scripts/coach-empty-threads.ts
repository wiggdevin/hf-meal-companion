// W088 (B070): read-only report of live coach threads holding no message (excludes weekly_review).
import { hash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/server/paged-read";
import { runCli } from "./_root-a-cli";

export type ThreadRow = { id: string; user_id: string; kind: string; created_at: string };
export type EmptyThreadPorts = { threads: (b: string) => Promise<ThreadRow[]>; hasMessage: (id: string) => Promise<boolean> };
export type ReportArgs = { olderThanDays: number; production: boolean };
export function parseArgs(argv: readonly string[]): ReportArgs {
  const args: ReportArgs = { olderThanDays: 1, production: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--production") args.production = true;
    else if (argv[i] === "--older-than-days") {
      const days = Number(argv[++i]);
      if (!Number.isInteger(days) || days < 1) throw new Error("--older-than-days takes a whole number of days, at least 1");
      args.olderThanDays = days;
    } else throw new Error(`coach-empty-threads is a read-only report; unknown argument ${argv[i]}`);
  }
  return args;
}
export async function emptyThreads(ports: EmptyThreadPorts, before: string): Promise<ThreadRow[]> {
  const threads = await ports.threads(before);
  const empty: ThreadRow[] = [];
  for (let at = 0; at < threads.length; at += 8) {
    const batch = threads.slice(at, at + 8);
    const held = await Promise.all(batch.map((t) => ports.hasMessage(t.id)));
    batch.forEach((t, i) => { if (!held[i]) empty.push(t); });
  }
  return empty;
}
export const reportLines = (rows: readonly ThreadRow[]): string[] => [
  ...rows.map((r) => `${r.id}\t${hash("sha256", r.user_id).slice(0, 12)}\t${r.kind}\t${r.created_at}`),
  `${rows.length} empty thread${rows.length === 1 ? "" : "s"} (review each; a cleared chat looks the same)`];
export const databasePorts = (db: SupabaseClient): EmptyThreadPorts => ({
  threads: (before) => fetchAllRows<ThreadRow>((f, t) => db.from("coach_threads")
    .select("id, user_id, kind, created_at").is("deleted_at", null).neq("kind", "weekly_review")
    .lt("created_at", before).order("id").range(f, t)),
  hasMessage: async (threadId) => {
    const { count, error } = await db.from("coach_messages").select("id", { count: "exact", head: true }).eq("thread_id", threadId);
    if (error) throw new Error(error.message);
    return (count ?? 0) > 0;
  },
});
export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  const { adminClientForCli } = await import("@/lib/server/admin");
  const before = new Date(Date.now() - args.olderThanDays * 86_400_000).toISOString();
  for (const line of reportLines(await emptyThreads(databasePorts(adminClientForCli({ production: args.production })), before))) {
    console.log(line);
  }
}
runCli(import.meta.url, main);
