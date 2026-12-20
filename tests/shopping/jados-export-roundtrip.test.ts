// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SharePreviewSheet from "@/components/shopping/SharePreviewSheet";
import type { Aisle } from "@/lib/foods/aisle";
import {
  buildExportPayload, exportAsCsv, exportAsJson, exportAsMarkdown, exportShoppingList,
  parseCsvExport, parseJsonExport, parseMarkdownExport, parseShoppingExport,
} from "@/lib/shopping/export-roundtrip";
import { listAsText, parseListText, type ExportedListItem } from "@/lib/shopping/quick-add";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const makeLine = (id: string, over: Partial<ShoppingLine>): ShoppingLine => ({
  id, periodId: "p-1", origin: "plan", name: "Item", identity: null, category: "core",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const AWKWARD_NAMES = [
  "Apples, Honeycrisp, organic", "2% milk - half gallon", "Stir-fry mix – spicy (extra)",
  "Tofu — firm, extra-pressed", "100% whole wheat bread, 24 oz", "0% Greek yogurt (32oz) [plain]",
  "Almond milk (unsweetened) [1L]", "Oats {rolled} (gluten-free)", "Beans — 3 cans (low-sodium)",
  "豆腐 (絹) — 300g入り", "خيار طازج [500]", "Куриная грудка, 1-2 шт (охл.)", "Ελαιόλαδο (έξτρα παρθένο)",
  "김치 (배추) - 1kg", "दाल (तूर) [500]", "Crème fraîche, 30% — léger",
  "In cart", "No store", "Harbor Market", "Market 24/7 — East [Main]",
];
const AWKWARD_STORES: Pick<SavedStore, "placeId" | "name">[] = [
  { placeId: "s-harbor", name: "Harbor Market" }, { placeId: "s-incart", name: "In cart" },
  { placeId: "s-brackets", name: "Market 24/7 — East [Main]" },
  { placeId: "s-cyrillic", name: "Супермаркет №1, Центр" }, { placeId: "s-cjk", name: "市場 (東)" },
];
const RULE_MARKS = [
  null, { verdict: "blocked" as const, reason: "Contains dairy (milk)." },
  { verdict: "unknown" as const, reason: "Ingredients not checked (label missing)." },
  { verdict: "blocked" as const, reason: "Contains peanuts." },
];
function expectedItemsFor(
  lines: readonly ShoppingLine[], stores: readonly Pick<SavedStore, "placeId" | "name">[],
): ExportedListItem[] {
  const byId = new Map(stores.map((s) => [s.placeId, s.name]));
  const toExp = (l: ShoppingLine, store: string | null): ExportedListItem => {
    const raw = l.buyGrams ?? l.needGrams;
    const grams = raw === null ? null : Math.round(raw);
    const n = l.packageGrams && l.packageGrams > 0 && l.buyGrams && l.buyGrams > 0
      ? Math.round(l.buyGrams / l.packageGrams) : 0;
    const ok = n > 0 && Math.abs(l.buyGrams! - n * l.packageGrams!) < 0.001;
    return {
      name: l.name, checked: l.checked, grams, unit: grams === null ? null : "g",
      packs: ok ? n : null, packageGrams: ok ? Math.round(l.packageGrams!) : null, store,
    };
  };
  const split = (ls: readonly ShoppingLine[], st: string | null) =>
    [...ls.filter((l) => !l.checked), ...ls.filter((l) => l.checked)].map((l) => toExp(l, st));
  if (!stores.length || !lines.some((l) => Boolean(l.storePlaceId))) return split(lines, null);
  const byStore = new Map<string, { label: string; lines: ShoppingLine[] }>();
  const loose: ShoppingLine[] = [];
  for (const l of lines) {
    const label = l.storePlaceId ? byId.get(l.storePlaceId) : undefined;
    if (!label || !l.storePlaceId) { loose.push(l); continue; }
    (byStore.get(l.storePlaceId) ?? byStore.set(l.storePlaceId, { label, lines: [] }).get(l.storePlaceId)!)
      .lines.push(l);
  }
  const ordered = [...byStore.entries()]
    .sort(([aId, a], [bId, b]) => a.label.localeCompare(b.label) || aId.localeCompare(bId)).map(([, g]) => g);
  if (loose.length) ordered.push({ label: "", lines: loose });
  return ordered.flatMap((g) => split(g.lines, g.label || null));
}

describe("export round trips (listAsText, JSON, CSV, Markdown, SharePreviewSheet)", () => {
  it("round-trips 120 generated lists, 'In cart' store names, and parenthesized rule marks", () => {
    const rand = rng(20261213);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rand() * a.length)];
    for (let trial = 0; trial < 120; trial++) {
      const subset = rand() < 0.7 ? AWKWARD_STORES.filter(() => rand() < 0.6) : [];
      const includeRuleMarks = rand() < 0.5;
      const title = trial % 15 === 0 ? "" : `List #${trial} — 12 Dec – 18 Dec [v2]`;
      const lines = Array.from({ length: Math.floor(rand() * 10) }, (_, i) => {
        const k = Math.floor(rand() * 4);
        const packageGrams = k === 2 ? 100 + Math.floor(rand() * 6) * 100 : null;
        const buyGrams = k === 1 ? 100 + Math.floor(rand() * 20) * 50
          : packageGrams ? packageGrams * (1 + Math.floor(rand() * 4)) : null;
        const roll = rand();
        const storePlaceId = subset.length > 0 && roll < 0.65 ? pick(subset).placeId
          : roll > 0.92 ? "osm:deleted-store" : null;
        return makeLine(`line-${i}`, {
          name: pick(AWKWARD_NAMES), origin: k === 0 ? "manual" : "plan", buyGrams, packageGrams,
          needGrams: k === 3 ? 50 + Math.floor(rand() * 15) * 25 : null,
          checked: rand() < 0.4, storePlaceId, ruleMark: pick(RULE_MARKS),
        });
      });
      const text = listAsText(title, lines, { stores: subset, includeRuleMarks });
      if (!includeRuleMarks) {
        expect(text).not.toContain("Off your rules:");
        expect(text).not.toContain("(Check:");
      }
      const parsed = parseListText(text);
      expect(parsed).toEqual({ title, items: expectedItemsFor(lines, subset) });
      expect(parseListText(text.replaceAll("\n", "\r\n"))).toEqual(parsed);
    }
    const inCart = { placeId: "s-incart", name: "In cart" };
    const checked = [makeLine("l1", { name: "In cart", checked: true, buyGrams: 500, packageGrams: 250, storePlaceId: "s-incart" })];
    expect(parseListText(listAsText("Week", checked, { stores: [inCart] }))).toEqual({
      title: "Week",
      items: [{ name: "In cart", checked: true, grams: 500, unit: "g", packs: 2, packageGrams: 250, store: "In cart" }],
    });
    expect(parseListText(listAsText("", checked, { stores: [inCart] })).items[0].store).toBe("In cart");
    expect(parseListText(listAsText("Week", [makeLine("l2", { name: "In cart", checked: true, buyGrams: 200 })])))
      .toEqual({
        title: "Week",
        items: [{ name: "In cart", checked: true, grams: 200, unit: "g", packs: null, packageGrams: null, store: null }],
      });
    const ruled = [makeLine("l1", {
      name: "Cheese (cheddar)", buyGrams: 500, packageGrams: 250,
      ruleMark: { verdict: "blocked", reason: "Contains dairy (milk)." },
    })];
    const withM = listAsText("Week", ruled, { includeRuleMarks: true });
    const withoutM = listAsText("Week", ruled, { includeRuleMarks: false });
    expect(withM).toContain("☐ Cheese (cheddar) — 500 g (2 × 250 g packs) (Off your rules: Contains dairy (milk).)");
    expect(withoutM).toBe("Week\n\n☐ Cheese (cheddar) — 500 g (2 × 250 g packs)");
    const exp = {
      title: "Week",
      items: [{ name: "Cheese (cheddar)", checked: false, grams: 500, unit: "g", packs: 2, packageGrams: 250, store: null }],
    };
    expect([parseListText(withM), parseListText(withoutM)]).toEqual([exp, exp]);
  });

  it("round-trips lossless JSON/CSV/Markdown (incl. empty title/notes) and wires SharePreviewSheet", () => {
    const STORES = [
      { placeId: "store-harbor", name: "Harbor Market" },
      { placeId: "store-cedar", name: "Cedar Grocer, East — [Main]" },
    ];
    const overrides = new Map<string, Aisle>([["chickpeas", "pantry"]]);
    const lines = [
      makeLine("l-1", {
        name: 'Chickpeas, "organic" — canned', needGrams: 500, confirmedStockGrams: 0, buyGrams: 1000,
        packageGrams: 500, storePlaceId: "store-harbor", note: 'Low sodium, aisle 4\nPrefer "Eden" brand -- no BPA',
      }),
      makeLine("l-2", {
        name: "豆腐 (絹) — 300g", needGrams: 500, confirmedStockGrams: 0, buyGrams: 600,
        packageGrams: 300, storePlaceId: "store-cedar", checked: true, note: "Check expiration date",
      }),
      makeLine("l-3", {
        origin: "manual", category: "manual", name: "Dish soap", confirmedStockGrams: 0, note: "Unscented",
      }),
    ];
    const exp = buildExportPayload("Week 50 — Dec 14–20", lines, { stores: STORES, overrides, includeNotes: true });
    const csv = exportAsCsv(exp);
    const md = exportAsMarkdown(exp);
    for (const h of ["## Harbor Market", "## Cedar Grocer, East — [Main]", "### Pantry"]) expect(md).toContain(h);
    expect([parseJsonExport(exportAsJson(exp)), parseCsvExport(csv), parseCsvExport(csv.replaceAll("\n", "\r\n")),
      parseMarkdownExport(md), parseShoppingExport(md, "markdown")]).toEqual([exp, exp, exp, exp, exp]);
    const noNotesP = buildExportPayload("", lines, { stores: STORES, includeNotes: false });
    expect(noNotesP.items.every((i) => i.note === null)).toBe(true);
    expect([parseJsonExport(exportAsJson(noNotesP)), parseCsvExport(exportAsCsv(noNotesP)),
      parseMarkdownExport(exportAsMarkdown(noNotesP))]).toEqual([noNotesP, noNotesP, noNotesP]);

    render(createElement(SharePreviewSheet, { title: "Week 50", lines, stores: STORES, overrides, onClose: vi.fn() }));
    const dialog = screen.getByRole("dialog", { name: "Share list" });
    const preview = within(dialog).getByLabelText("Shared list preview");
    const click = (name: string) => fireEvent.click(within(dialog).getByRole("button", { name }));
    expect(preview.textContent).toContain("Harbor Market");
    expect(preview.textContent).not.toContain("Low sodium");
    click("JSON");
    const noNotes = parseJsonExport(preview.textContent ?? "");
    expect([noNotes.title, noNotes.items.length, noNotes.items.every((i) => i.note === null)]).toEqual(["Week 50", 3, true]);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Include item notes/i }));
    const withNotes = parseJsonExport(preview.textContent ?? "");
    expect(withNotes.items.some((i) => i.note === "Unscented")).toBe(true);
    click("CSV");
    expect(parseCsvExport(preview.textContent ?? "")).toEqual(withNotes);
    click("Markdown");
    expect(parseMarkdownExport(preview.textContent ?? "")).toEqual(withNotes);
    expect(exportShoppingList("Week 50", lines, "markdown", { stores: STORES, overrides, includeNotes: true }))
      .toBe(preview.textContent);
  });
});
