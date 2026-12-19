import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { resolveLabels, type LabelledQuery } from "@/lib/search/eval";
import { parseQuery } from "@/lib/search/query";
import { sql } from "./fixtures";

export const runLoadSynonyms = (): void => {
  execFileSync("pnpm", ["exec", "tsx", "scripts/load-synonyms.ts"], { encoding: "utf8", env: { ...process.env,
    SUPABASE_URL: process.env.SUPABASE_TEST_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_TEST_SERVICE_ROLE_KEY } });
};
export async function loadLabelledQueries(client: SupabaseClient): Promise<LabelledQuery[]> {
  const raw = readFileSync("docs/catalog/labelled-queries.jsonl", "utf8")
    .trim().split("\n").map((line) => JSON.parse(line) as LabelledQuery);
  const ids = [...new Set(raw.map((l) => l.sourceId).filter(Boolean))];
  const { data } = await client.from("catalog_foods").select("id, source, source_id").in("source_id", ids);
  return resolveLabels(raw, new Map(((data ?? []) as { id: number; source: string; source_id: string }[])
    .map((r) => [`${r.source}:${r.source_id}`, r.id] as const)));
}
export async function searchCatalog<T = Record<string, unknown>>(client: SupabaseClient, q: string, limit = 25): Promise<T[]> {
  const p = parseQuery(q);
  const { data, error } = await client.rpc("catalog_search", { p_q: p.raw, p_brand: p.brand, p_prep: p.prep, p_limit: limit });
  expect(error).toBeNull();
  return (data ?? []) as T[];
}
export const pgProc = (name: string, expr: string): string =>
  sql(`select ${expr} from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = '${name}'`);
export async function expectRateLimited(call: () => Promise<Response>, limit: number, code?: string): Promise<void> {
  for (let i = 0; i < limit; i += 1) expect((await call()).status).toBe(200);
  const res = await call();
  expect([res.status, res.headers.get("retry-after")]).toEqual([429, "60"]);
  if (code) expect((await res.json()).error).toBe(code);
}
