/**
 * Loads the published average prices behind the "Estimated cost" card into lib/shopping/average/prices.json.
 * Run it about once a month, after the CPI release: `pnpm exec tsx scripts/average-prices/build.ts`, then look at the diff.
 * Every number comes from its own source, and none is filled in: when one food has no price, the loader stops and the file stays as it was.
 *   - US average prices by month: Bureau of Labor Statistics, public API without a key (25 series in one request).
 *   - Fruit, vegetables and juice by year: USDA Economic Research Service, two CSV files.
 *   - Price level for goods by state and year: Bureau of Economic Analysis, regional price parities (table SARPP).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCsv } from "../priors/csv";
import { AVERAGE_FOODS, shareKey } from "@/lib/shopping/average/foods";
import { blsLatest, ersPrices, stateLevels, usable, wantedPrices } from "./sources";

const OUT = "lib/shopping/average/prices.json";
const BLS = "https://api.bls.gov/publicAPI/v1/timeseries/data/";
const BEA = "https://apps.bea.gov/regional/zip/SARPP.zip";
/**
 * The year of the USDA tables is on their page, not in the files: https://www.ers.usda.gov/data-products/fruit-and-vegetable-prices
 * So the loader stops when a file is not the one that year was read for. Look at the page, then change the year and the sums together.
 */
const ERS_YEAR = 2023, ERS_SUMS = ["b7fc0b4a9c11d7ff1599959297da3c175efdbb6bb7e543e5493f4acc06f0d45d", "7228c4bccd6a60c6e383aff930a2c76e8daca045eda61945e484e632b26aa406"];
const ERS = ["https://www.ers.usda.gov/media/6210/all-fruits-average-prices-csv-format.csv", "https://www.ers.usda.gov/media/6240/all-vegetables-average-prices-csv-format.csv"];

async function get(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}
async function bls(ids: readonly string[]) {
  const found: ReturnType<typeof blsLatest> = [];
  for (let i = 0; i < ids.length; i += 25) {
    const res = await get(BLS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seriesid: ids.slice(i, i + 25) }) });
    found.splice(found.length, 0, ...blsLatest(await res.json()));
  }
  return found;
}
async function ers() {
  const files = await Promise.all(ERS.map(async (url) => Buffer.from(await (await get(url)).arrayBuffer())));
  files.forEach((file, i) => {
    const sum = createHash("sha256").update(file).digest("hex");
    if (sum !== ERS_SUMS[i]) throw new Error(`${ERS[i]} is a new file (sha256 ${sum}). Read its year on the USDA page, then change ERS_YEAR and ERS_SUMS.`);
  });
  return ersPrices(files.map((file) => parseCsv(file.toString("utf8"))));
}
async function bea() {
  const dir = mkdtempSync(join(tmpdir(), "sarpp-"));
  try {
    writeFileSync(join(dir, "sarpp.zip"), Buffer.from(await (await get(BEA)).arrayBuffer()));
    execFileSync("unzip", ["-q", "-j", join(dir, "sarpp.zip"), "SARPP_STATE_*.csv", "-d", dir]);
    const name = execFileSync("ls", [dir], { encoding: "utf8" }).split("\n").find((f) => f.startsWith("SARPP_STATE_"));
    if (!name) throw new Error("no state table in SARPP.zip");
    return stateLevels(parseCsv(readFileSync(join(dir, name), "latin1")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
async function main() {
  const wanted = AVERAGE_FOODS.map((f) => f.key), monthly = usable(await bls(wanted.filter((k) => !k.startsWith("ers:")))), [yearly, levels] = [await ers(), await bea()];
  const usd = wantedPrices({ ...monthly.usd, ...yearly.usd }, wanted);
  // A whole share says nothing, so only the others are kept.
  const eaten = Object.fromEntries([...new Set(AVERAGE_FOODS.map(shareKey))].flatMap((k) => (yearly.eaten[k] > 0 && yearly.eaten[k] !== 1 ? [[k, yearly.eaten[k]]] : [])));
  const next = { month: monthly.month, produceYear: ERS_YEAR, levelYear: levels.year, readOn: new Date().toISOString().slice(0, 10), usd, eaten, states: levels.states };
  writeFileSync(OUT, `${JSON.stringify(next, null, 1)}\n`);
  console.log(`${OUT}: ${Object.keys(usd).length} foods, ${Object.keys(next.states).length} states, prices of ${next.month}.`);
}
void main().catch((cause) => { console.error(cause instanceof Error ? cause.message : cause); process.exitCode = 1; });
