import { describe, expect, it } from "vitest";
import { planInputs, resolveCode, type CodeMaps } from "@/scripts/priors/fndds-inputs";
import { batchByDish, buildRows, diffRows, replaceBatches, type InputRow } from "@/scripts/priors/fndds-inputs-rows";
import { postWriteFindings, releaseFindings, type ReleaseEvidence } from "@/scripts/priors/fndds-release";
import { assertImportTarget, parseImportArgs } from "@/scripts/priors/import-guard";
import { FNDDS_RELEASE, INPUT_SOURCES } from "@/scripts/priors/input-sources";
import { writeDishes, type ReplaceDishes } from "@/scripts/import-fndds-inputs";
import { licenceFindings } from "@/scripts/priors/sources";

const P_REF = "fivatgdpuenszxxnijpc", O_REF = "abcdefghijklmnopqrst";
const PROD = `https://${P_REF}.supabase.co`, OTHER = `https://${O_REF}.supabase.co`, LOOP = "http://127.0.0.1:54321";
const maps: CodeMaps = {
  fnddsByCode: new Map([["58106210", "2710010"], ["11111000", "2705385"]]), foundationByNdb: new Map([["100260", "2346405"]]),
  srByNdb: new Map([["1077", { fdcId: "171265", description: "Milk, whole, 3.25% milkfat, with added vitamin D" }],
    ["7028", { fdcId: "168000", description: "Ham, sliced, pre-packaged, deli meat (96%fat free, water added)" }],
    ["11540", { fdcId: "170500", description: "Tomato juice, canned, with salt added" }]]),
};
const inp = (fdc: string, seq: number, code: string, g: number, d = "x") =>
  ({ id: `${fdc}-${seq}`, fdc_id: fdc, seq_num: String(seq), sr_code: code, sr_description: d, gram_weight: String(g) });
const row = (rev: number, seq: number, food = 1): InputRow =>
  ({ food_revision_id: rev, seq, input_catalog_food_id: food, grams: 1, source: "fndds", estimated: true });
const foods = [{ fdc_id: "2710010", food_code: "58106210" }, { fdc_id: "2705385", food_code: "11111000" },
  { fdc_id: "2705383", food_code: "11000000" }];
const guard = (args: readonly string[], url: string) => () => assertImportTarget(parseImportArgs([...args]), url);
describe("FNDDS inputs, release identity, write guard, and atomic writes", () => {
  it("resolves FNDDS, SR, Foundation, modified SR, and fortificants only when valid", () => {
    for (const [c, d, exp] of [
      ["58106210", "Lasagna", { kind: "fndds", source: "fdc_fndds", fdcId: "2710010" }],
      ["1077", "Milk", { kind: "sr_legacy", source: "fdc_sr_legacy", fdcId: "171265" }],
      ["100260", "Spinach, baby", { kind: "foundation", source: "fdc_foundation", fdcId: "2346405" }],
      ["907028", "REDUCED SODIUM: Ham, sliced, pre-packaged, deli meat (96%fat free, water added)",
        { kind: "sr_modified", source: "fdc_sr_legacy", fdcId: "168000" }],
      ["911540", "LOW SODIUM: Tomato juice, canned", { kind: "sr_modified", source: "fdc_sr_legacy", fdcId: "170500" }],
      ["907028", "REDUCED SODIUM: Bologna", null], ["907028", "Ham, sliced", null],
      ["999328", "Vitamin D as ingredient", { kind: "fortificant" }],
      ["999001", "Vitamin B composite in cereals", { kind: "fortificant" }],
      ["999328", "Lard", null], ["99999999", "Mystery stew", null], ["12345", "Unknown SR", null],
    ] as const) expect(resolveCode(c, d, maps), `${c}:${d}`).toEqual(exp);
  });
  it("plans dishes in seq order, flags unresolved/bad rows, diffs to convergence, and batches whole dishes", () => {
    const rows = [inp("2710010", 2, "1077", 40), inp("2710010", 1, "11111000", 60),
      inp("2710010", 3, "999328", 0.001, "Vitamin D as ingredient"), inp("2705385", 1, "1077", 100)];
    const plan = planInputs(rows, foods, maps);
    expect(plan.report).toMatchObject({ fnddsFoods: 3, dishesListingInputs: 2, dishesWithStoredInputs: 2, sourceRows: 4,
      storedRows: 3, fortificantRows: 1, fortificantCodes: ["999328"], unresolved: [],
      byKind: { fndds: 1, sr_legacy: 2, foundation: 0, sr_modified: 0 } });
    expect(plan.dishes.get("2710010")!.map((i) => i.seq)).toEqual([1, 2]);
    expect(planInputs([...rows, inp("2705385", 2, "424242", 5, "Mystery")], foods, maps).report.unresolved)
      .toEqual([{ dishFdcId: "2705385", seq: 2, code: "424242", description: "Mystery" }]);
    expect(() => planInputs([inp("2705385", 1, "1077", 0)], foods, maps)).toThrow(/out of range/);
    expect(() => planInputs([inp("2705385", 1, "1077", 5), inp("2705385", 1, "1077", 6)], foods, maps)).toThrow(/listed twice/);
    const bp = planInputs([inp("2710010", 1, "11111000", 60), inp("2710010", 2, "1077", 40)], foods, maps);
    const cat = [{ id: 1, source: "fdc_fndds", source_id: "2710010" }, { id: 2, source: "fdc_fndds", source_id: "2705385" },
      { id: 3, source: "fdc_sr_legacy", source_id: "171265" }];
    const act = [{ id: 10, catalog_food_id: 1, catalog_version_id: 7 }], res = buildRows(bp, cat, act, 7);
    expect([res.problems, res.rows]).toEqual([[], [
      { food_revision_id: 10, seq: 1, input_catalog_food_id: 2, grams: 60, source: "fndds", estimated: true },
      { food_revision_id: 10, seq: 2, input_catalog_food_id: 3, grams: 40, source: "fndds", estimated: true }]]);
    const other = buildRows(bp, cat, [{ ...act[0], catalog_version_id: 8 }], 7);
    const miss = buildRows(bp, cat.filter((f) => f.id !== 3), act, 7);
    expect([other.rows, other.problems[0]]).toEqual([[], expect.stringMatching(/belongs to catalog version 8, not 7/)]);
    expect([miss.rows, miss.problems[0]]).toEqual([[], expect.stringMatching(/not in the catalog/)]);
    const stored = [{ ...res.rows[0] }, { ...res.rows[1], grams: 41 }, { ...res.rows[1], seq: 3 }, row(99, 1, 3)];
    expect(diffRows(res.rows, stored, res.revisionIds))
      .toEqual({ upserts: [res.rows[1]], deletes: [{ food_revision_id: 10, seq: 3 }], unchanged: 1 });
    expect(diffRows(res.rows, res.rows, res.revisionIds)).toEqual({ upserts: [], deletes: [], unchanged: 2 });
    expect(batchByDish([row(1, 1), row(1, 2), row(2, 1), row(2, 2), row(3, 1)], 3).map((b) => b.map((r) => r.food_revision_id)))
      .toEqual([[1, 1], [2, 2, 3]]);
  });
  it("clears cc0-1.0 sources, enforces remote/local target & flag guards, and rejects spoofed URLs", () => {
    expect([licenceFindings(INPUT_SOURCES, false), INPUT_SOURCES.map((s) => s.licence)]).toEqual([[], ["cc0-1.0", "cc0-1.0", "cc0-1.0"]]);
    for (const a of [[], ["--dry-run"]]) expect(guard(a, PROD)).not.toThrow();
    for (const u of [LOOP, "http://localhost:54321", "http://[::1]:54321"]) expect(guard(["--commit"], u)).not.toThrow();
    for (const [args, url, err] of [[["--commit"], OTHER, /non-local host/], [["--commit", "--production"], OTHER, /--project-ref/],
      [["--commit", "--project-ref", O_REF], OTHER, /non-local host/],
      [["--commit", "--production", "--project-ref", P_REF], OTHER, /does not match/],
      [["--commit", "--production", "--project-ref", O_REF], OTHER, null],
      [["--commit"], PROD, /non-local host/], [["--commit", "--production", "--project-ref", P_REF], PROD, null],
      [["--commit", "--production", "--project-ref", "x"], LOOP, /local stack/], [["--production"], LOOP, /--commit/],
      [["--commit", "--production", "--project-ref", "db"], "https://db.example.com", /exactly https/],
      [["--commit", "--production", "--project-ref", O_REF], `${OTHER}/?x=${P_REF}`, /exactly https/],
    ] as const) if (err) expect(guard(args, url)).toThrow(err); else expect(guard(args, url)).not.toThrow();
    for (const [args, re] of [[["--fix"], /unknown argument/], [["--dry-run", "--commit"], /exclude/],
      [["--project-ref"], /needs a value/]] as const) expect(() => parseImportArgs([...args])).toThrow(re);
    const flags = parseImportArgs(["--commit", "--production", "--project-ref", P_REF]);
    for (const ok of [PROD, `${PROD}/`]) expect(() => assertImportTarget(flags, ok)).not.toThrow();
    for (const s of [`https://${P_REF}.attacker.example`, `${PROD}.evil.com`, `${PROD}:8443`, `https://user:pass@${P_REF}.supabase.co`,
      `https://user@${P_REF}.supabase.co`, `http://${P_REF}.supabase.co`, `ftp://${P_REF}.supabase.co`, `${PROD}/rest/v1`, `${PROD}/?x=1`,
      `${PROD}/#x`, `https://${P_REF.toUpperCase()}.supabase.co.`, `https://x.${P_REF}.supabase.co`,
      "https://aws-0-us-east-1.pooler.supabase.com",
      `postgresql://postgres.${P_REF}:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
    ]) expect(() => assertImportTarget(flags, s), s).toThrow();
  });
  it("proves pinned release identity, keeps dishes atomic on failure, and rechecks after write", async () => {
    const good = (): ReleaseEvidence => ({ zipSha256: FNDDS_RELEASE.zipSha256, ledgerSha256: FNDDS_RELEASE.zipSha256,
      files: { "fndds/2021-2023/input_food.csv": ["a", "a"], "fndds/2021-2023/survey_fndds_food.csv": ["b", "b"] },
      versions: [{ id: 3, source: "fdc_fndds", version_label: FNDDS_RELEASE.versionLabel, is_active: true },
        { id: 1, source: "fdc_fndds", version_label: "2026-06-01", is_active: false }],
      zipRows: [{ fdcId: "2705383", description: "Milk, human", contentHash: "h1", nutrients: [], portions: [] }],
      dbRows: [{ fdcId: "2705383", description: "Milk, human", contentHash: "h1", nutrients: [], portions: [] }] });
    expect(releaseFindings(good())).toEqual({ findings: [], versionId: 3 });
    for (const [mut, re] of [
      [(e: ReleaseEvidence) => { e.zipSha256 = "0".repeat(64); }, /workspace zip/],
      [(e: ReleaseEvidence) => { e.files["fndds/2021-2023/input_food.csv"] = ["a", "z"]; }, /not the file inside/],
      [(e: ReleaseEvidence) => { e.ledgerSha256 = null; }, /import ledger/],
      [(e: ReleaseEvidence) => { e.versions = e.versions.filter((v) => v.id !== 3); }, /0 fdc_fndds version/],
      [(e: ReleaseEvidence) => { e.versions[0].is_active = false; }, /not the active/],
      [(e: ReleaseEvidence) => { e.dbRows = [{ ...e.dbRows[0], description: "Milk, cow" }]; }, /1 changed/],
      [(e: ReleaseEvidence) => { e.zipRows = []; e.dbRows = []; }, /do not match the pinned zip/],
    ] as const) { const e = good(); mut(e); expect([releaseFindings(e).versionId, releaseFindings(e).findings.join()])
      .toEqual([null, expect.stringMatching(re)]); }
    expect(replaceBatches([row(1, 1), row(1, 2), row(2, 1), row(3, 1)], { upserts: [row(1, 2)],
      deletes: [{ food_revision_id: 3, seq: 2 }], unchanged: 2 }).flat()).toEqual([row(1, 1), row(1, 2), row(3, 1)]);
    let table = [row(1, 1, 9), row(1, 2, 9), row(2, 1, 9), row(2, 2, 9), row(2, 3, 9)], calls = 0;
    const next = [row(1, 1), row(1, 2), row(2, 1), row(2, 2)];
    const batches = replaceBatches(next, diffRows(next, table, new Set([1, 2])), 2);
    const replace: ReplaceDishes = async (revs, rs) => { if ((calls += 1) === 2) throw new Error("connection reset");
      table = [...table.filter((r) => !revs.includes(r.food_revision_id)), ...rs]; };
    await expect(writeDishes(batches, replace)).rejects.toThrow(/connection reset/);
    for (const d of [1, 2]) expect(new Set(table.filter((r) => r.food_revision_id === d).map((r) => r.input_catalog_food_id)).size).toBe(1);
    expect([table.filter((r) => r.food_revision_id === 1).map((r) => r.input_catalog_food_id),
      table.filter((r) => r.food_revision_id === 2).length]).toEqual([[1, 1], 3]);
    expect([postWriteFindings(3, { findings: [], versionId: 3 }), postWriteFindings(3, { findings: [], versionId: 4 }).length])
      .toEqual([[], 1]);
    expect(postWriteFindings(3, { findings: ["release: catalog version 3 (2026-09-12) is not the active fdc_fndds version"],
      versionId: null }).join()).toMatch(/changed during the import/);
  });
});
