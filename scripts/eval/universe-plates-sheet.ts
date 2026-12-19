import { readFileSync } from "node:fs";
import { planMealsForDay, type LayoutSlot } from "@/lib/foods/layout-plan";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { CUISINES, type CuisineKey } from "@/lib/foods/universe/vocabulary";
import { admitUniverse } from "@/lib/foods/world/admission";
import { snapshotFoodsV3 } from "@/lib/foods/world/snapshot-foods";
import { openWorldInputs } from "@/lib/meals/open-world";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { SNAPSHOT_V3, type MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { argValue, writeText } from "./_shared";

export const ACCEPTANCE = { minPerCuisine: 0.85, maxGapBelowBest: 0.10, minLabelledPerCuisine: 10 } as const;
const SLOTS: readonly (LayoutSlot & { occasion: string })[] = [
  { id: "meal-1", clock: "08:00", occasion: "breakfast", target: { kcal: 500, protein: 35, carbs: 52.5, fat: 16.7 } },
  { id: "meal-2", clock: "12:30", occasion: "lunch", target: { kcal: 550, protein: 38, carbs: 58, fat: 18 } },
  { id: "meal-3", clock: "15:30", occasion: "snack", target: { kcal: 250, protein: 15, carbs: 26, fat: 9 } },
  { id: "meal-4", clock: "19:00", occasion: "dinner", target: { kcal: 700, protein: 52, carbs: 72, fat: 23 } },
];
const ITEMS = UNIVERSE.map(deriveItem).filter((item): item is UniverseItem => item !== null);
const PARTS = Object.fromEntries(ITEMS.map((item) => [item.entry.id, item.parts]));

function snapshotFor(cuisine: CuisineKey): MealSnapshotV3 {
  const adm = admitUniverse(ITEMS, { profile: EMPTY_PROFILE, preferenceFlags: [], avoidFamilies: new Set() });
  const foods = snapshotFoodsV3({ own: [], admittedRefIds: [], admittedUniverseIds: adm.admitted, plateRules: [],
    context: { profile: { m: 0, identities: [] }, identities: new Map(), dislikes: [], cuisines: [cuisine],
      prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" }, universeParts: PARTS, graph: null } });
  return { schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION,
    universeHash: UNIVERSE_HASH, prefVersion: PREFERENCE_VERSION, priorVersion: "neutral", graphVersion: "none",
    accountId: "00000000-0000-4000-8000-000000000000", rulesVersion: 1, evidenceVersion: 1,
    computedAt: "2026-10-08T00:00:00.000Z", inputsHash: "sheet", world: "open", focusUntil: null, plateRules: [],
    admittedUniverseIds: adm.admitted, admittedRefIds: [], foods,
    excluded: adm.excluded.map(({ id, verdict, reason }) => ({ id, verdict, reason })),
    eligible: { eligibleRefIds: [], eligibleFoodIds: [], eligibleCatalogFoodIds: [],
      excluded: [], rulesRevision: 1, preferenceFlags: [] } };
}

type SheetRow = { id: string; cuisine: CuisineKey; occasion: string; plate: string };
type LabelRow = { id: string; occasion: string; plate: string; cuisines: CuisineKey[] };
export function labelRows(per: number): LabelRow[] {
  const byPlate = new Map<string, LabelRow>(), occCount = new Map<string, number>();
  for (const r of sheetRows(per)) {
    const k = `${r.occasion}\u0000${r.plate}`, hit = byPlate.get(k);
    if (hit) hit.cuisines.push(r.cuisine);
    else {
      const n = (occCount.get(r.occasion) ?? 0) + 1;
      occCount.set(r.occasion, n);
      byPlate.set(k, { id: `${r.occasion}-${n}`, occasion: r.occasion, plate: r.plate, cuisines: [r.cuisine] });
    }
  }
  return [...byPlate.values()];
}

export function sheetRows(per: number, maxDates = 90): SheetRow[] {
  const rows: SheetRow[] = [];
  for (const cuisine of CUISINES) {
    const open = openWorldInputs(snapshotFor(cuisine), {}, {});
    const seen = new Map(SLOTS.map((s) => [s.occasion, new Set<string>()]));
    for (let i = 0; i < maxDates; i++) {
      if ([...seen.values()].every((s) => s.size >= per)) break;
      const date = new Date(Date.UTC(2026, 9, 8) + i * 86_400_000).toISOString().slice(0, 10);
      for (const { slot, meal } of planMealsForDay(date, SLOTS, open.foods, undefined, open.evidence, open).meals) {
        const occ = SLOTS.find((s) => s.id === slot)?.occasion ?? "other";
        const plate = meal.components.map((p) => p.name).sort().join(" + "), set = seen.get(occ);
        if (!set || set.size >= per || set.has(plate)) continue;
        set.add(plate); rows.push({ id: `${cuisine}-${occ}-${set.size}`, cuisine, occasion: occ, plate });
      }
    }
  }
  return rows;
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); out.push(row); }
  return out;
}

export function scoreSheet(text: string): { passes: boolean; lines: string[] } {
  const [header, ...body] = parseCsv(text), col = (n: string) => header.indexOf(n);
  const tally = new Map<string, { yes: number; total: number }>();
  for (const row of body) {
    const label = (row[col("plausible")] ?? "").trim().toLowerCase();
    if (label !== "y" && label !== "n") continue;
    const listed = (row[col("cuisines")] ?? "").trim();
    for (const c of listed === "all" ? CUISINES : listed.split(/\s+/)) {
      const e = tally.get(c) ?? { yes: 0, total: 0 };
      e.total++; if (label === "y") e.yes++; tally.set(c, e);
    }
  }
  const shares = CUISINES.map((c) => {
    const e = tally.get(c) ?? { yes: 0, total: 0 };
    return { c, ...e, share: e.total ? e.yes / e.total : 0 };
  });
  const best = Math.max(...shares.map((r) => r.share));
  let passes = true;
  const lines = shares.map((r) => {
    const reasons: string[] = [];
    if (r.total < ACCEPTANCE.minLabelledPerCuisine) reasons.push(`only ${r.total} labelled`);
    if (r.share < ACCEPTANCE.minPerCuisine) reasons.push("below 85 %");
    if (best - r.share > ACCEPTANCE.maxGapBelowBest) reasons.push("more than 10 points below the best");
    if (reasons.length) passes = false;
    return `${r.c.padEnd(16)} ${(r.share * 100).toFixed(1).padStart(5)} % (${r.yes}/${r.total})`
      + (reasons.length ? `  FAIL: ${reasons.join("; ")}` : "");
  });
  return { passes, lines };
}

function main(argv: readonly string[]): void {
  const score = argValue(argv, "--score");
  if (score) {
    const { passes, lines } = scoreSheet(readFileSync(score, "utf8"));
    console.log(lines.join("\n"));
    console.log(passes ? "PASS: acceptance 7 holds on this sheet" : "FAIL: acceptance 7 does not hold");
    process.exitCode = passes ? 0 : 1; return;
  }
  const per = Number(argValue(argv, "--per") ?? 12);
  if (!Number.isInteger(per) || per < 1 || per > 20) throw new Error("--per must be an integer from 1 to 20");
  const out = argValue(argv, "--out") ?? `docs/eval/universe-plates/sheet-${UNIVERSE_VERSION}.csv`, rows = labelRows(per);
  writeText(out, `${["id,occasion,plate,cuisines,plausible,note", ...rows.map((r) => [r.id, r.occasion, r.plate,
    r.cuisines.length === CUISINES.length ? "all" : r.cuisines.join(" "), "", ""].map(csvCell).join(","))].join("\n")}\n`);
  console.log(`wrote ${rows.length} distinct plates (${CUISINES.length} cuisines, up to ${per} per meal each) to ${out}`);
}
if (process.argv[1]?.endsWith("universe-plates-sheet.ts")) main(process.argv.slice(2));
