import { rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadPairing, loadPairingTable } from "@/lib/foods/pairing/artifacts";
import { gatedPairingTable, manifestNamesRuling } from "@/lib/foods/pairing/gate";
import { parsePairingTable } from "@/lib/foods/pairing/schema";
import { PAIRING_DIR, TABLE_FILE } from "@/lib/foods/pairing/table";
import { buildPairing } from "@/scripts/pairing/build";
import { runPairingChecks } from "@/scripts/pairing/check-pairing";
import { PASSING_EVIDENCE } from "@/tests/helpers/pairing-evidence";
import {
  CO_FEATURES, CO_TABLE, COMMITTED_MANIFEST as cm, COMMITTED_TABLE as ct, pairingCheckout,
} from "./_pairing_helpers";
import { readJson, tempDirs, type Rec } from "./_priors_helpers";

const mkDir = tempDirs("w1c-gate-");
const checkout = (ruling: "approved" | "missing" | "changed", edit: { manifest?: (m: Rec) => void; tableText?: (t: string) => string } = {},
  table = CO_TABLE) => pairingCheckout(mkDir, table, { ruling, ...edit, activation: table === CO_TABLE ? { co: PASSING_EVIDENCE } : {} });
describe("pairing NCHS gate and identity checks", () => {
  it("keeps committed co server-side at weight 0, Ahn withheld, and passes identity checks", () => {
    expect([CO_FEATURES.size > 1000, manifestNamesRuling(cm), cm.nhanes?.weight, ct.rows]).toEqual([true, true, 0, []]);
    expect(cm.nhanes?.requires).toMatch(/holdout.*replay/);
    expect([cm.withheld.map((i) => i.id), cm.sources.some((s) => /ahn|flavor/i.test(`${s.id} ${s.name}`))])
      .toEqual([["ahn-2011"], false]);
    expect(loadPairing(process.cwd())).toEqual({ table: ct });
  });
  it("keeps co under approved ruling, drops it when missing/changed/unnamed, and rejects tampering", () => {
    const ok = loadPairingTable(checkout("approved"))!;
    expect([ok.rows, ok.rows.some((r) => r.co !== undefined)]).toEqual([CO_TABLE.rows, true]);
    for (const r of ["missing", "changed"] as const) {
      const t = loadPairingTable(checkout(r))!; expect([t.absent.includes("co"), t.rows]).toEqual([true, []]);
    }
    expect(loadPairingTable(checkout("approved", { manifest: (m) => { m.ruling = null; } }))!.rows).toEqual([]);
    expect(gatedPairingTable(CO_TABLE, null).rows).toEqual([]);
    const drop = checkout("approved", { tableText: (t) => t.replace(/\n\{"anchor"[^\n]*\},(?=\n)/, "") });
    expect(parsePairingTable(readJson(path.join(drop, PAIRING_DIR, TABLE_FILE)))?.rows.length).toBe(CO_TABLE.rows.length - 1);
    expect([loadPairing(drop), loadPairingTable(drop)]).toEqual([{ refused: "table_hash" }, null]);
    const bad = checkout("approved", { tableText: (t) => t.replace(/"pair":0\.\d+/, '"pair":0.99') });
    expect([parsePairingTable(readJson(path.join(bad, PAIRING_DIR, TABLE_FILE))), loadPairing(bad)])
      .toEqual([null, { refused: "table_invalid" }]);
    for (const [edit, refused] of [[(m: Rec) => { (m.curated as Rec).hash = "0".repeat(64); }, "curated_hash"],
      [(m: Rec) => { (m.table as Rec).rowsHash = "1".repeat(64); }, "rows_hash"],
      [(m: Rec) => { m.schema = 9; }, "manifest_invalid"]] as const) {
      expect(loadPairing(checkout("approved", { manifest: edit }))).toEqual({ refused });
    }
    const miss = checkout("approved"); rmSync(path.join(miss, PAIRING_DIR, TABLE_FILE));
    expect(loadPairing(miss)).toEqual({ refused: "table_missing" });
  });
  it.each(["missing", "changed"] as const)("build gate with ruling %s bundles no co", (ruling) => {
    const root = checkout(ruling, {}, ct), b = buildPairing(root, { workspace: path.join(root, "no-such-workspace") });
    expect([b.co, b.texts["co-consumption.json"], b.manifest.ruling, b.manifest.nhanes]).toEqual([null, null, null, null]);
    expect([b.manifest.sources, b.table.absent, b.table.rows]).toEqual([[], ["co", "jev", "comp"], []]);
    expect(runPairingChecks({ co: b.co, table: b.table, manifest: b.manifest })).toEqual([]);
  });
});
