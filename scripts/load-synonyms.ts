// Sync docs/catalog/synonyms.csv into catalog_synonyms (upsert + prune stale terms).
import { readFileSync } from "node:fs";
import { adminClient } from "@/lib/server/admin";
import { errMsg, flagValue } from "./_root-a-cli";

const HEADER = "term,expansion,source";
type Row = { term: string; expansion: string; source: string };
function parseCsv(text: string): Row[] {
  const lines = text.trim().split("\n").filter((l) => l.trim());
  const head = (lines[0] ?? "").split(",").map((h) => h.trim()).join(",");
  if (head !== HEADER) throw new Error(`unexpected CSV header.\n  expected: ${HEADER}\n  got:      ${head}`);
  return lines.slice(1).map((line, i) => {
    const cells = line.split(",");
    if (cells.length !== 3) throw new Error(`line ${i + 2}: expected 3 cells, got ${cells.length}`);
    return { term: cells[0], expansion: cells[1], source: cells[2] };
  });
}
function validate(rows: Row[]): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const norm = r.term.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const checks: [boolean, string][] = [
      [r.term !== norm, `  "${r.term}": term must be lowercase and unaccented`],
      [r.term.trim() !== r.term, `  "${r.term}": term has surrounding whitespace`],
      [!r.term.length, "  a row has an empty term"],
      [r.term.split(" ").length > 2, `  "${r.term}": catalog_expand_query matches one or two tokens`],
      [!r.expansion.trim().length, `  "${r.term}": empty expansion`],
      [r.expansion === r.term, `  "${r.term}": expands into itself`], [seen.has(r.term), `  "${r.term}": named twice`]];
    for (const [bad, msg] of checks) if (bad) problems.push(msg);
    seen.add(r.term);
  }
  if (problems.length) throw new Error(`${problems.length} problem(s) in the synonym sheet:\n${problems.join("\n")}`);
}
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const csvPath = flagValue(argv, "--csv") ?? "docs/catalog/synonyms.csv";
  const rows = parseCsv(readFileSync(csvPath, "utf8"));
  validate(rows);
  const admin = adminClient();
  const { data, error: readErr } = await admin.from("catalog_synonyms").select("term");
  if (readErr) throw new Error(`catalog_synonyms read failed: ${readErr.message}`);
  const present = new Set(((data ?? []) as { term: string }[]).map((r) => r.term));
  const wanted = new Set(rows.map((r) => r.term));
  const stale = [...present].filter((t) => !wanted.has(t));
  console.log(`${rows.length} rows in ${csvPath}; ${present.size} in the table; ${stale.length} to delete`);
  if (argv.includes("--dry-run")) {
    for (const r of rows) console.log(`  would upsert ${r.term} -> ${r.expansion} (${r.source})`);
    for (const t of stale) console.log(`  would delete ${t}`);
    return console.log("dry run: nothing written");
  }
  const { error: upErr } = await admin.from("catalog_synonyms").upsert(rows, { onConflict: "term" });
  if (upErr) throw new Error(`catalog_synonyms upsert failed: ${upErr.message}`);
  if (stale.length) {
    const { error: delErr } = await admin.from("catalog_synonyms").delete().in("term", stale);
    if (delErr) throw new Error(`catalog_synonyms delete failed: ${delErr.message}`);
  }
  console.log(`loaded ${rows.length} synonyms, deleted ${stale.length}`);
}
main().catch((e: unknown) => { console.error(errMsg(e)); process.exit(1); });
