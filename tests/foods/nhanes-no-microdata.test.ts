import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ARTIFACT_DIR } from "@/lib/foods/universe/prior";
import { MICRODATA_FIELDS } from "@/scripts/priors/check-artifact";
import { walkFiles, withTempDir } from "./_priors_helpers";

const MEDIA = /\.(ico|png|jpe?g|gif|webp|avif|woff2?|ttf|otf|mp3|mp4|webm)$/i;
const DATA_BINARY = new RegExp(`\\.(${["xpt", "sas7bdat", "parquet", "feather", "arrow", "orc", "avro", "db", "sqlite3?",
  "duckdb", "dta", "sav", "rds", "rda", "rdata", "h5", "hdf5", "npy", "npz", "pkl", "pickle", "gz", "zip", "bz2", "xz",
  "zst", "7z", "tar"].join("|")})$`, "i");
const LOCAL_ONLY = new Set([".DS_Store", path.join("supabase", ".temp"), path.join("supabase", ".branches")]);
const SOURCE = /\.(ts|tsx|js|mjs|cjs|json|sql|md|css)$/;
const files = (dir: string) => walkFiles(dir, (n, f) => LOCAL_ONLY.has(n) || LOCAL_ONLY.has(f));
function violations(file: string): string[] {
  const name = path.basename(file);
  if (MEDIA.test(name)) return [];
  if (DATA_BINARY.test(name)) return [`${file}: data or archive format`];
  const bytes = readFileSync(file);
  if (bytes.includes(0)) return [`${file}: binary file`];
  return MICRODATA_FIELDS.test(name) || MICRODATA_FIELDS.test(bytes.toString("latin1"))
    ? [`${file}: respondent-level field name`] : [];
}
const scanned = ["app", "lib", "components", "supabase"].flatMap(files);
describe("H2: no NHANES microdata in the app", () => {
  it("scans shipped trees and finds no microdata, extract, binary, or offline-build import", () => {
    expect([scanned.length > 500, scanned.some((f) => f.startsWith(ARTIFACT_DIR))]).toEqual([true, true]);
    expect(scanned.flatMap(violations)).toEqual([]);
    expect(scanned.filter((f) => SOURCE.test(f)
      && /(?:from|import)\s*\(?\s*["'][^"']*scripts\/(?:priors|pairing)/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("catches extracts in every data format and matches survey field names", () => {
    withTempDir("h2-", (dir) => {
      const rows = "SEQN,DR1IFDCD,DR1IGRMS\n109263,11111000,244\n";
      const cases: Record<string, string | Buffer> = { "dr1iff.csv": rows, "dr1iff.tsv": rows.replace(/,/g, "\t"),
        "notes.txt": rows, "cells.json": JSON.stringify([{ SEQN: 109263, rate: 0.1 }]), extract: rows,
        "DR1IFF_L.xpt": "HEADER RECORD*******LIBRARY", "dr1iff.parquet": "PAR1", "survey.db": "SQLite format 3",
        "survey.sqlite": "x", "dr1iff.csv.gz": "x", "rows.bin": Buffer.from([0x50, 0x41, 0x52, 0x31, 0, 1, 2]),
        "SEQN-map.ts": "export const x = 1;\n" };
      for (const [n, body] of Object.entries(cases)) writeFileSync(path.join(dir, n), body);
      expect(files(dir).filter((f) => violations(f).length > 0).map((f) => path.basename(f)).sort())
        .toEqual(Object.keys(cases).sort());
      writeFileSync(path.join(dir, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
      writeFileSync(path.join(dir, "cells.csv"), "cohort,food_key,rate,n_eff\nadult,apple,0.12,410\n");
      expect([violations(path.join(dir, "icon.png")), violations(path.join(dir, "cells.csv"))]).toEqual([[], []]);
    });
    for (const n of ["SEQN", "RIAGENDR", "RIDAGEYR", "RIDRETH3", "DR1IFDCD", "DR2IGRMS", "WTDRD1PP", "SDMVPSU"]) {
      expect(MICRODATA_FIELDS.test(`select ${n} from x`)).toBe(true);
    }
  });
});
