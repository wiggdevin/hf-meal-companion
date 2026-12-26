/** Reads the answers of the three sources. Pure: every number is taken as it stands there, and a row that does not read right is an error. */
import { STATES } from "@/lib/shopping/average/states";

type Row = Readonly<Record<string, string>>;
export type Monthly = { id: string; month: string; usd: number };
/** A price that is missing for more than this many months is not an average of today. */
const MONTHS_OLD_MAX = 3;
const monthNumber = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
const price = (text: string, where: string): number => {
  const n = Number(text);
  if (!text.trim() || !(n > 0)) throw new Error(`no price in ${where}: ${JSON.stringify(text)}`);
  return n;
};

/** BLS public API: the newest month with a value, for each series. A month without enough prices is a dash there. */
export function blsLatest(body: unknown): Monthly[] {
  const { status, message, Results } = body as { status?: string; message?: string[]; Results?: { series?: { seriesID: string; data: { year: string; period: string; value: string }[] }[] } };
  if (status !== "REQUEST_SUCCEEDED") throw new Error(`BLS answered ${status}: ${(message ?? []).join(" ")}`);
  return (Results?.series ?? []).flatMap(({ seriesID, data }) => {
    const rows = data.filter((d) => /^M(?:0[1-9]|1[0-2])$/.test(d.period) && Number(d.value) > 0).map((d) => ({ id: seriesID, month: `${d.year}-${d.period.slice(1)}`, usd: Number(d.value) }));
    return rows.sort((a, b) => b.month.localeCompare(a.month)).slice(0, 1);
  });
}
/** The newest month of all, and the prices that are not much older. */
export function usable(rows: readonly Monthly[]): { month: string; usd: Record<string, number> } {
  const month = rows.map((r) => r.month).sort().at(-1);
  if (!month) throw new Error("BLS sent no price");
  return { month, usd: Object.fromEntries(rows.filter((r) => monthNumber(month) - monthNumber(r.month) <= MONTHS_OLD_MAX).map((r) => [r.id, r.usd])) };
}
/** The wanted prices and no others. One that is missing stops the loader, so that the file stays as it was: such a food is gone for good, or its source changed. */
export function wantedPrices(all: Readonly<Record<string, number>>, wanted: readonly string[]): Record<string, number> {
  const missing = wanted.filter((k) => !(all[k] > 0));
  if (missing.length) throw new Error(`No price now for: ${missing.join("; ")}. Nothing was written. Look at the source, or take the food out of foods.ts.`);
  return Object.fromEntries([...new Set(wanted)].map((k) => [k, all[k]]));
}
/** USDA: what is sold by the pound, and juice by the pint, as `ers:<form>:<name>`. `eaten` is the preparation yield: what is on the plate for one pound bought. */
export function ersPrices(tables: readonly (readonly Row[])[]): { usd: Record<string, number>; eaten: Record<string, number> } {
  const usd: Record<string, number> = {}, eaten: Record<string, number> = {};
  for (const row of tables.flat()) {
    // The files start with a byte order mark, which sticks to the name of the first column.
    const name = (row.Fruit ?? row.Vegetable ?? row["\ufeffFruit"] ?? row["\ufeffVegetable"] ?? "").trim(), unit = row.AverageRetailPriceUnitOfMeasure ?? "", key = `ers:${row.Form}:${name}`;
    if (!name || !row.Form) throw new Error(`no name in the USDA row ${JSON.stringify(row)}`);
    if (!(row.Form === "Juice" ? unit.startsWith("per pint (16 fluid ounces ready to drink)") : unit === "per pound")) continue;
    usd[key] = price(row.AverageRetailPrice, `USDA ${name}`); eaten[key] = price(row.PreparationYieldFactor, `the yield of USDA ${name}`);
  }
  return { usd, eaten };
}
/** BEA table SARPP: the goods line of each state in the newest year. */
export function stateLevels(rows: readonly Row[]): { year: number; states: Record<string, number> } {
  const year = Math.max(...Object.keys(rows[0] ?? {}).filter((k) => /^20\d\d$/.test(k)).map(Number));
  if (!Number.isFinite(year)) throw new Error("no year in the BEA table");
  const goods = rows.filter((r) => /^RPPs?: Goods$/i.test((r.Description ?? "").trim())), states = Object.fromEntries(STATES.map(([fips, code, name]) => {
    const row = goods.find((r) => r.GeoFIPS?.replace(/[" ]/g, "") === `${fips}000`);
    if (!row) throw new Error(`no goods line for ${name}`);
    return [code, price(row[String(year)], `BEA ${name}`)];
  }));
  return { year, states };
}
