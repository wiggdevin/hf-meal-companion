import { describe, expect, it } from "vitest";
import { listAsText, parseListText, type ExportedListItem } from "@/lib/shopping/quick-add";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

/** Deterministic mulberry32 PRNG so the generated corpus is reproducible across runs. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AWKWARD_NAMES = [
  "Apples, Honeycrisp, organic",
  "2% milk - half gallon",
  "Stir-fry mix – spicy (extra)",
  "Tofu — firm, extra-pressed",
  "100% whole wheat bread, 24 oz",
  "0% Greek yogurt (32oz) [plain]",
  "Almond milk (unsweetened) [1L]",
  "Oats {rolled} (gluten-free)",
  "Beans — 3 cans (low-sodium)",
  "豆腐 (絹) — 300g入り",
  "خيار طازج [500]",
  "Куриная грудка, 1-2 шт (охл.)",
  "Ελαιόλαδο (έξτρα παρθένο)",
  "김치 (배추) - 1kg",
  "दाल (तूर) [500]",
  "Crème fraîche, 30% — léger",
  "In cart",
  "No store",
  "Harbor Market",
  "Market 24/7 — East [Main]",
];

const AWKWARD_STORES: Pick<SavedStore, "placeId" | "name">[] = [
  { placeId: "s-harbor", name: "Harbor Market" },
  { placeId: "s-incart", name: "In cart" },
  { placeId: "s-brackets", name: "Market 24/7 — East [Main]" },
  { placeId: "s-cyrillic", name: "Супермаркет №1, Центр" },
  { placeId: "s-cjk", name: "市場 (東)" },
];

const RULE_MARKS = [
  null,
  { verdict: "blocked" as const, reason: "Contains dairy (milk)." },
  { verdict: "unknown" as const, reason: "Ingredients not checked (label missing)." },
  { verdict: "blocked" as const, reason: "Contains peanuts." },
];

function makeLine(index: number, over: Partial<ShoppingLine>): ShoppingLine {
  return {
    id: `line-${index}`,
    periodId: "p-1",
    origin: "plan",
    name: "Item",
    identity: null,
    category: "core",
    needGrams: null,
    confirmedStockGrams: null,
    buyGrams: null,
    packageGrams: null,
    purchaseConversionStatus: "known",
    sources: [],
    pinned: false,
    checked: false,
    note: null,
    revision: 1,
    ...over,
  };
}

function expectedItemsFor(
  lines: readonly ShoppingLine[],
  stores: readonly Pick<SavedStore, "placeId" | "name">[],
): ExportedListItem[] {
  const storeById = new Map(stores.map((s) => [s.placeId, s.name]));
  const hasAssigned = stores.length > 0 && lines.some((l) => Boolean(l.storePlaceId));
  const toExport = (line: ShoppingLine, storeName: string | null): ExportedListItem => {
    const gramsRaw = line.buyGrams ?? line.needGrams;
    const grams = gramsRaw === null ? null : Math.round(gramsRaw);
    const unit = grams === null ? null : "g";
    let packs: number | null = null;
    let packageGrams: number | null = null;
    if (line.packageGrams !== null && line.packageGrams > 0 && line.buyGrams !== null && line.buyGrams > 0) {
      const count = Math.round(line.buyGrams / line.packageGrams);
      if (count > 0 && Math.abs(line.buyGrams - count * line.packageGrams) < 0.001) {
        packs = count;
        packageGrams = Math.round(line.packageGrams);
      }
    }
    return { name: line.name, checked: line.checked, grams, unit, packs, packageGrams, store: storeName };
  };

  if (!hasAssigned) {
    const open = lines.filter((l) => !l.checked).map((l) => toExport(l, null));
    const done = lines.filter((l) => l.checked).map((l) => toExport(l, null));
    return [...open, ...done];
  }

  const byStore = new Map<string, { label: string; lines: ShoppingLine[] }>();
  const loose: ShoppingLine[] = [];
  for (const line of lines) {
    const storeName = line.storePlaceId ? storeById.get(line.storePlaceId) : undefined;
    if (!storeName || !line.storePlaceId) {
      loose.push(line);
    } else {
      const bucket = byStore.get(line.storePlaceId) ?? { label: storeName, lines: [] };
      bucket.lines.push(line);
      byStore.set(line.storePlaceId, bucket);
    }
  }

  const ordered = [...byStore.entries()]
    .sort(([aId, a], [bId, b]) => a.label.localeCompare(b.label) || aId.localeCompare(bId))
    .map(([, g]) => g);
  if (loose.length) ordered.push({ label: "", lines: loose });

  return ordered.flatMap((group) => {
    const storeName = group.label || null;
    return [
      ...group.lines.filter((l) => !l.checked).map((l) => toExport(l, storeName)),
      ...group.lines.filter((l) => l.checked).map((l) => toExport(l, storeName)),
    ];
  });
}

describe("listAsText / parseListText round trip", () => {
  it("round-trips 120 generated lists with awkward names, scripts, store names and rule marks", () => {
    const rand = rng(20261213);
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];

    for (let trial = 0; trial < 120; trial++) {
      const useStores = rand() < 0.7;
      const storeSubset = useStores
        ? AWKWARD_STORES.filter(() => rand() < 0.6)
        : [];
      const count = Math.floor(rand() * 10);
      const includeRuleMarks = rand() < 0.5;
      const title = trial % 15 === 0 ? "" : `List #${trial} — 12 Dec – 18 Dec [v2]`;

      const lines: ShoppingLine[] = [];
      for (let i = 0; i < count; i++) {
        const name = pick(AWKWARD_NAMES);
        const amountKind = Math.floor(rand() * 4);
        let buyGrams: number | null = null;
        let needGrams: number | null = null;
        let packageGrams: number | null = null;
        if (amountKind === 1) {
          buyGrams = 100 + Math.floor(rand() * 20) * 50;
        } else if (amountKind === 2) {
          packageGrams = 100 + Math.floor(rand() * 6) * 100;
          const packs = 1 + Math.floor(rand() * 4);
          buyGrams = packageGrams * packs;
        } else if (amountKind === 3) {
          needGrams = 50 + Math.floor(rand() * 15) * 25;
        }

        const assignRoll = rand();
        let storePlaceId: string | null = null;
        if (storeSubset.length > 0 && assignRoll < 0.65) {
          storePlaceId = pick(storeSubset).placeId;
        } else if (assignRoll > 0.92) {
          storePlaceId = "osm:deleted-store";
        }

        lines.push(
          makeLine(i, {
            name,
            origin: amountKind === 0 ? "manual" : "plan",
            buyGrams,
            needGrams,
            packageGrams,
            checked: rand() < 0.4,
            storePlaceId,
            ruleMark: pick(RULE_MARKS),
          }),
        );
      }

      const text = listAsText(title, lines, { stores: storeSubset, includeRuleMarks });
      if (!includeRuleMarks) {
        expect(text).not.toContain("Off your rules:");
        expect(text).not.toContain("(Check:");
      }

      const parsed = parseListText(text);
      expect(parsed.title).toBe(title);
      expect(parsed.items).toEqual(expectedItemsFor(lines, storeSubset));

      // CRLF clipboard normalization round-trips identically.
      expect(parseListText(text.replaceAll("\n", "\r\n"))).toEqual(parsed);
    }
  });

  it("distinguishes a saved store literally named 'In cart' from the flat-list 'In cart' section", () => {
    const inCartStore = { placeId: "s-incart", name: "In cart" };
    const checkedOnlyAtStore = [
      makeLine(1, { name: "In cart", checked: true, buyGrams: 500, packageGrams: 250, storePlaceId: "s-incart" }),
    ];
    const grouped = listAsText("Week", checkedOnlyAtStore, { stores: [inCartStore] });
    expect(parseListText(grouped)).toEqual({
      title: "Week",
      items: [
        { name: "In cart", checked: true, grams: 500, unit: "g", packs: 2, packageGrams: 250, store: "In cart" },
      ],
    });

    // Even with an empty title, a single checked item under store "In cart" keeps store: "In cart".
    const emptyTitleGrouped = listAsText("", checkedOnlyAtStore, { stores: [inCartStore] });
    expect(parseListText(emptyTitleGrouped).items[0].store).toBe("In cart");

    // Flat list with 0 open items and 1 checked item parses store: null (flat "In cart" divider).
    const flatCheckedOnly = listAsText("Week", [makeLine(2, { name: "In cart", checked: true, buyGrams: 200 })]);
    expect(parseListText(flatCheckedOnly)).toEqual({
      title: "Week",
      items: [
        { name: "In cart", checked: true, grams: 200, unit: "g", packs: null, packageGrams: null, store: null },
      ],
    });
  });

  it("strips rule marks whose reason itself contains parentheses without losing the amount", () => {
    const lines = [
      makeLine(1, {
        name: "Cheese (cheddar)",
        buyGrams: 500,
        packageGrams: 250,
        ruleMark: { verdict: "blocked", reason: "Contains dairy (milk)." },
      }),
    ];
    const withMarks = listAsText("Week", lines, { includeRuleMarks: true });
    expect(withMarks).toContain("☐ Cheese (cheddar) — 500 g (2 × 250 g packs) (Off your rules: Contains dairy (milk).)");
    expect(parseListText(withMarks)).toEqual({
      title: "Week",
      items: [
        { name: "Cheese (cheddar)", checked: false, grams: 500, unit: "g", packs: 2, packageGrams: 250, store: null },
      ],
    });

    const withoutMarks = listAsText("Week", lines, { includeRuleMarks: false });
    expect(withoutMarks).toBe("Week\n\n☐ Cheese (cheddar) — 500 g (2 × 250 g packs)");
    expect(parseListText(withoutMarks)).toEqual(parseListText(withMarks));
  });
});
