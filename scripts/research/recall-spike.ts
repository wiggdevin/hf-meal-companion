/** W159 spike: pulls recent openFDA food enforcement records to tests/fixtures/recalls/snapshot.json. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { indexRecall, type RecallRecord } from "@/lib/shopping/recall-match";
const OUT = resolve(process.cwd(), "tests/fixtures/recalls/snapshot.json");
async function main(): Promise<void> {
  const i = process.argv.indexOf("--limit"), raw = i > -1 ? Number(process.argv[i + 1]) : 20;
  const limit = Number.isInteger(raw) && raw > 0 ? raw : 20;
  const res = await fetch(`https://api.fda.gov/food/enforcement.json?limit=${limit}&sort=report_date:desc`);
  if (!res.ok) throw new Error(`openFDA answered HTTP ${res.status}`);
  const results = ((await res.json()) as { results?: RecallRecord[] }).results ?? [];
  const withUpc = results.map(indexRecall).filter((r) => r.gtin14.length > 0).length;
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify({ fetchedAt: new Date().toISOString(), results }, null, 2)}\n`);
  console.log(`records: ${results.length}\nwith a valid UPC/GTIN: ${withUpc} `
    + `(${results.length ? Math.round((100 * withUpc) / results.length) : 0}%)\nwrote ${OUT}`);
}
main().catch((e: unknown) => { console.error(e); process.exit(1); });
