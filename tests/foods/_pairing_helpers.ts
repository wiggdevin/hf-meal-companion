import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parsePairingManifest, parsePairingTable, type ActivationEvidence } from "@/lib/foods/pairing/schema";
import {
  buildPairingTable, PAIR_CO_TARGET_WEIGHT, PAIR_WEIGHTS, PAIRING_DIR, PAIRING_MANIFEST_FILE, pairKey,
  rowsCuratedHash, TABLE_FILE, type PairingTable,
} from "@/lib/foods/pairing/table";
import { pairingText, readCoFeatures } from "@/scripts/pairing/artifact-io";
import { fixedPairs } from "@/scripts/pairing/pairs";
import { copyRuling, readJson, type Rec } from "./_priors_helpers";

export const PAIRS = fixedPairs(), CO_FEATURES = readCoFeatures();
export const CO_TABLE = buildPairingTable(PAIRS, { co: CO_FEATURES, jev: null, comp: null },
  { ...PAIR_WEIGHTS, co: PAIR_CO_TARGET_WEIGHT });
export const COMMITTED_TABLE_TEXT = readFileSync(path.join(PAIRING_DIR, TABLE_FILE), "utf8");
export const COMMITTED_TABLE = parsePairingTable(JSON.parse(COMMITTED_TABLE_TEXT))!;
export const COMMITTED_MANIFEST = parsePairingManifest(readJson(path.join(PAIRING_DIR, PAIRING_MANIFEST_FILE)))!;
export const keyedPairs = (val: number, limit = 50) =>
  new Map(PAIRS.filter((p) => p.b >= 0.3).slice(0, limit).map((p) => [pairKey(p.anchor, p.side, p.template), val] as const));
export type CheckoutOpts = { ruling?: "approved" | "missing" | "changed"; activation?: Record<string, ActivationEvidence>;
  manifest?: (m: Rec) => void; tableText?: (text: string) => string };
export function pairingCheckout(mkDir: () => string, table: PairingTable, opts: CheckoutOpts = {}): string {
  const root = mkDir(), dir = path.join(root, PAIRING_DIR), text = pairingText(table);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, TABLE_FILE), opts.tableText ? opts.tableText(text) : text);
  const m = readJson(path.join(PAIRING_DIR, PAIRING_MANIFEST_FILE));
  m.table = { ...m.table, sha256: createHash("sha256").update(text).digest("hex"), rows: table.rows.length,
    rowsHash: rowsCuratedHash(table.rows), absent: table.absent };
  m.activation = opts.activation ?? {};
  opts.manifest?.(m);
  writeFileSync(path.join(dir, PAIRING_MANIFEST_FILE), JSON.stringify(m));
  if ((opts.ruling ?? "approved") === "approved") copyRuling(root);
  else if (opts.ruling === "changed") copyRuling(root, "# Refused\n\nNHANES may not be used.\n");
  return root;
}
