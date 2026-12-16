// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SharePreviewSheet from "@/components/shopping/SharePreviewSheet";
import type { Aisle } from "@/lib/foods/aisle";
import {
  buildExportPayload,
  exportAsCsv,
  exportAsJson,
  exportAsMarkdown,
  exportShoppingList,
  parseCsvExport,
  parseJsonExport,
  parseMarkdownExport,
  parseShoppingExport,
} from "@/lib/shopping/export-roundtrip";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const STORES: Pick<SavedStore, "placeId" | "name">[] = [
  { placeId: "store-harbor", name: "Harbor Market" },
  { placeId: "store-cedar", name: "Cedar Grocer, East — [Main]" },
];

function makeLine(over: Partial<ShoppingLine>): ShoppingLine {
  return {
    id: "l-1",
    periodId: "p-1",
    origin: "plan",
    name: "Chickpeas",
    identity: null,
    category: "core",
    needGrams: 500,
    confirmedStockGrams: 0,
    buyGrams: 500,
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

describe("Lossless Markdown, CSV, and JSON shopping export round-trip (04a)", () => {
  const overrides = new Map<string, Aisle>([["chickpeas", "pantry"]]);
  const lines: ShoppingLine[] = [
    makeLine({
      id: "l-1",
      name: 'Chickpeas, "organic" — canned',
      buyGrams: 1000,
      packageGrams: 500,
      storePlaceId: "store-harbor",
      checked: false,
      note: 'Low sodium, aisle 4\nPrefer "Eden" brand -- no BPA',
    }),
    makeLine({
      id: "l-2",
      name: "豆腐 (絹) — 300g",
      buyGrams: 600,
      packageGrams: 300,
      storePlaceId: "store-cedar",
      checked: true,
      note: "Check expiration date",
    }),
    makeLine({
      id: "l-3",
      origin: "manual",
      category: "manual",
      name: "Dish soap",
      needGrams: null,
      buyGrams: null,
      packageGrams: null,
      storePlaceId: null,
      checked: false,
      note: "Unscented",
    }),
  ];

  it("round-trips store groups, aisles, quantities, units, pack counts, checked state, and notes across JSON, CSV, and Markdown", () => {
    const title = "Week 50 — Dec 14–20";
    const expected = buildExportPayload(title, lines, { stores: STORES, overrides, includeNotes: true });

    // JSON round-trip
    const json = exportAsJson(expected);
    expect(parseJsonExport(json)).toEqual(expected);

    // CSV round-trip (including commas, quotes, newlines, and em-dashes)
    const csv = exportAsCsv(expected);
    expect(parseCsvExport(csv)).toEqual(expected);
    expect(parseCsvExport(csv.replaceAll("\n", "\r\n"))).toEqual(expected);

    // Markdown round-trip (including `--` inside notes, multi-store & aisle sections)
    const md = exportAsMarkdown(expected);
    expect(md).toContain("## Harbor Market");
    expect(md).toContain("## Cedar Grocer, East — [Main]");
    expect(md).toContain("### Pantry");
    expect(parseMarkdownExport(md)).toEqual(expected);
    expect(parseShoppingExport(md, "markdown")).toEqual(expected);
  });

  it("preserves empty titles and excludes notes when includeNotes is false", () => {
    const payload = buildExportPayload("", lines, { stores: STORES, includeNotes: false });
    expect(payload.items.every((item) => item.note === null)).toBe(true);

    expect(parseJsonExport(exportAsJson(payload))).toEqual(payload);
    expect(parseCsvExport(exportAsCsv(payload))).toEqual(payload);
    expect(parseMarkdownExport(exportAsMarkdown(payload))).toEqual(payload);
  });

  it("wires the format picker (Plain text / Markdown / CSV / JSON) into SharePreviewSheet with live preview", () => {
    render(
      createElement(SharePreviewSheet, {
        title: "Week 50",
        lines,
        stores: STORES,
        overrides,
        onClose: vi.fn(),
      }),
    );

    const dialog = screen.getByRole("dialog", { name: "Share list" });
    const preview = within(dialog).getByLabelText("Shared list preview");

    // Default is Plain text without notes.
    expect(preview.textContent).toContain("Harbor Market");
    expect(preview.textContent).not.toContain("Low sodium");

    // Switch to JSON -> valid lossless JSON preview, notes still opt-in off by default.
    fireEvent.click(within(dialog).getByRole("button", { name: "JSON" }));
    const parsedNoNotes = parseJsonExport(preview.textContent ?? "");
    expect(parsedNoNotes.title).toBe("Week 50");
    expect(parsedNoNotes.items).toHaveLength(3);
    expect(parsedNoNotes.items.every((item) => item.note === null)).toBe(true);

    // Opt-in notes toggle adds notes to JSON/CSV/Markdown previews.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Include item notes/i }));
    const parsedWithNotes = parseJsonExport(preview.textContent ?? "");
    expect(parsedWithNotes.items.some((item) => item.note === "Unscented")).toBe(true);

    // Switch to CSV -> parses cleanly with notes preserved.
    fireEvent.click(within(dialog).getByRole("button", { name: "CSV" }));
    const parsedCsv = parseCsvExport(preview.textContent ?? "");
    expect(parsedCsv).toEqual(parsedWithNotes);

    // Switch to Markdown -> parses cleanly with notes preserved.
    fireEvent.click(within(dialog).getByRole("button", { name: "Markdown" }));
    const parsedMd = parseMarkdownExport(preview.textContent ?? "");
    expect(parsedMd).toEqual(parsedWithNotes);
    expect(exportShoppingList("Week 50", lines, "markdown", { stores: STORES, overrides, includeNotes: true })).toBe(
      preview.textContent,
    );
  });
});
