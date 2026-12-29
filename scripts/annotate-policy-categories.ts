// Populate catalog_food_revisions.policy_categories and run offline facet warm (dry-run by default).
// --categories-only leaves out the facet warm, which asks a paid model about every food without stored answers. It only
// adds groups to rows sorted before: sorting a row, or taking a group off, would clear it for other bans.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { policyCategoriesFor, POLICY_CATEGORY_KEYS, type PolicyCategoryKey } from "@/lib/catalog/category-map";
import { catalogWarmFood } from "@/lib/foods/catalog-ingredients";
import { adminClientForCli } from "@/lib/server/admin";
import { errMsg, flagValue, readAllPages, runReactServerChild } from "./_root-a-cli";

const CHILD = "--category-annotator-react-server-child";
type RevisionRow = { id: number; catalog_food_id: number; description: string; brand: string | null; category: string | null;
  prep_state: string | null; policy_categories: string[] | null; catalog_foods: { source: string } | null;
  catalog_ingredients: { seq: number; name: string; raw_text: string | null }[];
  catalog_portions: { seq: number; description: string | null; is_default: boolean }[] };
const sameKeys = (a: string[] | null, b: string[]) =>
  a !== null && a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
const textArray = (values: string[]) => `{${values.map((v) => JSON.stringify(v)).join(",")}}`;
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
async function main(): Promise<void> {
  const argv = process.argv.slice(2).filter((a) => a !== CHILD);
  const [commit, outDir, limitRaw] = [argv.includes("--commit"), flagValue(argv, "--out"), flagValue(argv, "--limit")];
  const categoriesOnly = argv.includes("--categories-only");
  const limit = limitRaw !== undefined ? Number(limitRaw) : null;
  if (limit !== null && !Number.isFinite(limit)) throw new Error("--limit needs a number");
  const userId = process.env.FACET_WARM_USER_ID ?? process.env.SUPABASE_TEST_USER_ID;
  if (commit && !categoriesOnly && !userId) throw new Error("--commit requires FACET_WARM_USER_ID or SUPABASE_TEST_USER_ID for facet accounting");
  const admin = adminClientForCli({ production: argv.includes("--production") });
  const rows = await readAllPages<RevisionRow>(1000, (f, t) => admin.from("catalog_food_revisions")
    .select("id,catalog_food_id,description,brand,category,prep_state,policy_categories,"
      + "catalog_foods(source),catalog_ingredients(seq,name,raw_text),catalog_portions(seq,description,is_default)")
    .eq("is_active", true).order("id", { ascending: true }).range(f, t) as never, limit);
  const annotated = rows.map((row) => ({ row, keys: policyCategoriesFor({ description: row.description, category: row.category }) }));
  console.log(`${rows.length} active revision(s) read`);
  for (const key of POLICY_CATEGORY_KEYS) console.log(`  ${key}: ${annotated.filter((a) => a.keys.includes(key)).length}`);
  const differing = annotated.filter((a) => !sameKeys(a.row.policy_categories, a.keys));
  const changed = categoriesOnly
    ? differing.filter((a) => a.row.policy_categories?.every((k) => (a.keys as string[]).includes(k))) : differing;
  console.log(`  (rows with at least one key: ${annotated.filter((a) => a.keys.length).length})\n`
    + `${changed.length} revision(s) differ from what is stored`);
  if (categoriesOnly) console.log(`${differing.length - changed.length} revision(s) left as they are (never sorted, or would lose a group)`);
  for (const { row, keys } of changed.slice(0, 50)) {
    console.log(`  ${row.id} "${row.description}": [${row.policy_categories?.join(", ") ?? "not set"}] → [${keys.join(", ")}]`);
  }
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    for (const key of POLICY_CATEGORY_KEYS) {
      const sample = annotated.filter((a) => a.keys.includes(key)).slice(0, 30);
      const file = path.join(outDir, `${key as PolicyCategoryKey}.csv`);
      const body = ["revision_id,catalog_food_id,source,category,description", ...sample.map(({ row: r }) =>
        [String(r.id), String(r.catalog_food_id), r.catalog_foods?.source ?? "", r.category ?? "", r.description]
          .map(csvCell).join(","))].join("\n");
      writeFileSync(file, `${body}\n`, "utf8");
      console.log(`  sample: ${sample.length} row(s) → ${file}`);
    }
  }
  if (!commit) console.log("dry run: nothing written (pass --commit to write)");
  else {
    let written = 0;
    for (const { row, keys } of changed) {
      // Only where the row still holds what the keys were worked out from: a provider refresh can rewrite a revision.
      let update = admin.from("catalog_food_revisions").update({ policy_categories: keys })
        .eq("id", row.id).eq("description", row.description);
      update = row.category === null ? update.is("category", null) : update.eq("category", row.category);
      update = row.policy_categories === null ? update.is("policy_categories", null)
        : update.eq("policy_categories", textArray(row.policy_categories) as never);
      const { data, error } = await update.select("id");
      if (error) throw new Error(`update failed for revision ${row.id}: ${error.message}`);
      written += data.length;
    }
    console.log(`annotated ${written} revision(s), skipped ${changed.length - written} changed since they were read`);
  }
  if (categoriesOnly) return console.log("facet pass: left out (--categories-only)");
  const { ensureFacets } = await import("@/lib/foods/facet-warm");
  const res = await ensureFacets(rows.map(catalogWarmFood), { admin, dryRun: !commit, userId });
  res.batches.forEach((b, i) => console.log(`  facet batch ${i + 1}: ${b.foods} food(s), ${b.questions} question(s), `
    + `${b.estimatedTokens}/16000 estimated tokens`));
  console.log(`facet pass: ${res.judged} judged, ${res.skipped} skipped, ${res.unknown} unknown, ${res.writes} writes`);
}
if (!runReactServerChild(import.meta.url, CHILD, process.argv.slice(2))) {
  main().catch((e: unknown) => { console.error(errMsg(e)); process.exitCode = 1; });
}
