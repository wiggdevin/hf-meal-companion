/** Canonical artifact text and co-consumption reader for W1c pairing artifacts. */
import { join } from "node:path";
import { parseCoRows } from "@/lib/foods/pairing/schema";
import { CO_FILE, pairKey, PAIRING_DIR } from "@/lib/foods/pairing/table";
import { coFeature } from "@/scripts/pairing/co-consumption";
import { listJsonText, readJson } from "@/scripts/priors/artifact-io";
export const pairingText = (value: unknown): string => listJsonText(value, "rows");
export function readCoFeatures(dir: string = PAIRING_DIR): Map<string, number> {
  const raw = readJson(join(dir, CO_FILE));
  return new Map(((raw ? parseCoRows(raw) : null) ?? []).map((r) => [pairKey(r.anchor, r.side, r.template), coFeature(r)]));
}
