import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  contentHashOf, fingerprint, fingerprintDiff, nutrientKey, portionKey, readZipRows, releaseFindings, zipRowsFromHelper,
  type FingerprintRow, type ReleaseEvidence,
} from "@/scripts/priors/fndds-release";
import { FNDDS_DIR, FNDDS_FILES, FNDDS_RELEASE } from "@/scripts/priors/input-sources";
import { DEFAULT_WORKSPACE } from "@/scripts/priors/workspace";

const WORKSPACE = process.env.PRIORS_WORKSPACE ?? DEFAULT_WORKSPACE;
const HAVE = Object.values(FNDDS_FILES).every((f) => existsSync(join(WORKSPACE, f)));
const ev = (zipRows: FingerprintRow[], dbRows: FingerprintRow[]): ReleaseEvidence => ({
  zipSha256: FNDDS_RELEASE.zipSha256, files: {}, ledgerSha256: FNDDS_RELEASE.zipSha256,
  versions: [{ id: 3, source: "fdc_fndds", version_label: FNDDS_RELEASE.versionLabel, is_active: true }], zipRows, dbRows });
function variants(rows: FingerprintRow[]): [string, keyof ReturnType<typeof fingerprintDiff>, FingerprintRow[]][] {
  const at = rows.findIndex((r) => r.nutrients.length >= 2 && r.portions.length >= 1);
  const edit = (fn: (r: FingerprintRow) => FingerprintRow) => rows.map((r, i) => (i === at ? fn(r) : r));
  return [
    ["description", "changed", edit((r) => ({ ...r, description: `${r.description} (changed)`,
      contentHash: contentHashOf(`${r.description} (changed)`) }))],
    ["extra dish", "extra", [...rows, { ...rows[at], fdcId: "9999999" }]],
    ["missing dish", "missing", rows.filter((_, i) => i !== at)],
    ["nutrient amount", "changed", edit((r) => ({ ...r,
      nutrients: [`${r.nutrients[0].split("=")[0]}=${Number(r.nutrients[0].split("=")[1]) + 0.01}`, ...r.nutrients.slice(1)] }))],
    ["missing nutrient", "changed", edit((r) => ({ ...r, nutrients: r.nutrients.slice(1) }))],
    ["portion grams", "changed", edit((r) => ({ ...r, portions: [
      r.portions[0].replace(/\|([\d.]+)\|(true|false)$/, (_m, g, fl) => `|${Number(g) + 1}|${fl}`), ...r.portions.slice(1)] }))],
  ];
}
describe("the release fingerprint", () => {
  it("canonicalises numbers/keys identically to the DB and refuses synthetic diffs", () => {
    const rows = zipRowsFromHelper([JSON.stringify({ fdcId: "2", description: "Milk, NFS",
      nutrients: [["protein", "3.33"], ["calcium", "125.0"]], portions: [[1, "1 cup 10205", "244.0", true]] }),
      JSON.stringify({ fdcId: "1", description: "Milk, human", nutrients: [], portions: [] }), ""].join("\n"));
    expect(rows[0]).toEqual({ fdcId: "2", description: "Milk, NFS", contentHash: "ba796ff3dd45d22062f0dafb168b9189",
      nutrients: ["protein=3.33", "calcium=125"], portions: ["1|1 cup 10205|244|true"] });
    expect([nutrientKey("calcium", 125), portionKey(1, "1 cup 10205", 244, true), nutrientKey("vitamin_d", null)])
      .toEqual([nutrientKey("calcium", "125.0"), rows[0].portions[0], "vitamin_d=null"]);
    expect([fingerprint([...rows].reverse()), fingerprint([{ ...rows[0], nutrients: [...rows[0].nutrients].reverse() }, rows[1]])])
      .toEqual([fingerprint(rows), fingerprint(rows)]);
    for (const [name, kind, db] of variants(rows)) expect([releaseFindings(ev(rows, rows)).findings,
      releaseFindings(ev(rows, db)).versionId, fingerprintDiff(rows, db)[kind]], name).toEqual([[], null, 1]);
  });
});
// Define real-file suite only when pinned FNDDS files exist (Vitest runs describe bodies even when skipped).
if (!HAVE) describe.skip("real pinned FNDDS files (absent)", () => { it("needs the pinned FNDDS workspace", () => {}); });
else describe("real pinned FNDDS files", () => {
  it("covers all 5,432 FNDDS 2021-2023 foods and refuses any diff", () => {
    const zip = readZipRows(join(WORKSPACE, FNDDS_DIR));
    expect([zip.length, zip.reduce((s, r) => s + r.portions.length, 0)]).toEqual([5432, 22045]);
    expect(zip.filter((r) => r.nutrients.length).length).toBeGreaterThan(5400);
    for (const [name, kind, db] of variants(zip)) {
      const res = releaseFindings(ev(zip, db));
      expect([releaseFindings(ev(zip, zip)).findings, res.versionId, res.findings.join(), fingerprintDiff(zip, db)[kind]], name)
        .toEqual([[], null, expect.stringMatching(/do not match the pinned zip/), 1]);
    }
  });
});
