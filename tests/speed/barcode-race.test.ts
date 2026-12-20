/** T0 §4 / AC5 — OFF gets a 3 s head start before FDC joins the race; the loser is aborted. */
import { describe, expect, it, vi } from "vitest";
import { OFF_HEAD_START_MS, resolveBarcode } from "@/lib/server/barcode";
import { fakeClient } from "../barcode/fake-client";

const GTIN = "04006381333931";
const NOW = new Date("2026-09-19T12:00:00.000Z");
const OFF_PRODUCT = {
  code: GTIN, product_name: "Pouch", brands: "Ella's",
  nutriments: { "energy-kcal_100g": 60 }, ingredients_text: "Pear",
};
const FDC_PRODUCT = {
  fdcId: 1, description: "POUCH", gtinUpc: "4006381333931",
  foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 60 }],
};

function coldClient(readback = true) {
  const tables = {
    catalog_barcodes: [] as Record<string, unknown>[], constraint_profiles: [] as Record<string, unknown>[],
    catalog_barcode_lookups: [] as Record<string, unknown>[], catalog_food_revisions: [] as Record<string, unknown>[],
  };
  return fakeClient(tables, {
    catalog_write_provider_revision: () => {
      if (readback) {
        tables.catalog_barcodes.push({ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: NOW.toISOString() });
        tables.catalog_food_revisions.push({
          id: 34, catalog_food_id: 12, description: "Pouch", brand: "Ella's", quality_class: "crowd", quality_flags: [],
          is_active: true, catalog_versions: { version_label: "off-2026-09-19", imported_at: NOW.toISOString() },
          catalog_food_nutrients: [{ nutrient_code: "energy_kcal", amount_per_100g: 60 }],
          catalog_portions: [], catalog_ingredients: [],
        });
      }
      return { catalog_food_id: 12, revision_id: 34, version_label: "off-2026-09-19" };
    },
    get_or_create_food_ref: "11111111-1111-4111-8111-111111111111",
  });
}

function after<T>(ms: number, value: T) {
  const signals: (AbortSignal | undefined)[] = [];
  const fn = vi.fn((_gtin: string, deps?: { signal?: AbortSignal }) => {
    signals.push(deps?.signal);
    return new Promise<T>((resolve) => { setTimeout(() => resolve(value), ms); });
  });
  return { fn, signals };
}
const withFakeTimers = async (fn: () => Promise<void>) => {
  vi.useFakeTimers();
  try { await fn(); } finally { vi.useRealTimers(); }
};
const resolveWith = (client: ReturnType<typeof coldClient>["client"], fetchOff: unknown, fetchFdc?: unknown) =>
  resolveBarcode(client, client, "user-a", { gtin: GTIN }, {
    fetchOff: fetchOff as never, ...(fetchFdc ? { fetchFdc: fetchFdc as never } : {}), now: () => NOW,
  });

describe("OFF/FDC barcode race", () => {
  it("gives OFF a three-second head start", () => { expect(OFF_HEAD_START_MS).toBe(3000); });
  it("never asks FDC at all when OFF answers inside the head start", () => withFakeTimers(async () => {
    const { client } = coldClient();
    const fetchFdc = vi.fn();
    const run = resolveWith(client, after(500, OFF_PRODUCT).fn, fetchFdc);
    await vi.advanceTimersByTimeAsync(600);
    expect((await run).status).toBe("resolved");
    expect(fetchFdc).not.toHaveBeenCalled();
  }));
  it("asks FDC at once when OFF has already failed inside the head start", () => withFakeTimers(async () => {
    const { client } = coldClient();
    const fdc = after(200, FDC_PRODUCT);
    const run = resolveWith(client, after(100, { status: 404 }).fn, fdc.fn);
    await vi.advanceTimersByTimeAsync(400);
    await run;
    expect(fdc.fn).toHaveBeenCalled();
  }));
  it("AC5: OFF 5 s timeout with FDC in 1 s resolves in 4 s and aborts OFF", () => withFakeTimers(async () => {
    const { client } = coldClient();
    const [off, fdc] = [after(5000, { status: "timeout" }), after(1000, FDC_PRODUCT)];
    const run = resolveWith(client, off.fn, fdc.fn);
    let settled = false;
    void run.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(OFF_HEAD_START_MS + 900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toBe(true);
    expect((await run).status).toBe("resolved");
    expect(off.signals[0]?.aborted).toBe(true);
  }));
  it("prefers OFF when it wins and aborts FDC", () => withFakeTimers(async () => {
    const { client, rpc } = coldClient();
    const [off, fdc] = [after(3500, OFF_PRODUCT), after(4000, FDC_PRODUCT)];
    const run = resolveWith(client, off.fn, fdc.fn);
    await vi.advanceTimersByTimeAsync(5000);
    await run;
    expect(rpc).toHaveBeenCalledWith("catalog_write_provider_revision", expect.objectContaining({ p_source: "off" }));
    expect(fdc.signals[0]?.aborted).toBe(true);
    expect(off.signals[0]?.aborted).toBe(false);
  }));
  it("503s only when both lose, and records both failures", () => withFakeTimers(async () => {
    const { client, upserts } = coldClient();
    const run = resolveWith(client, after(4000, { status: "timeout" }).fn, after(4500, { status: 503 }).fn)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await run).toMatchObject({ status: 503, code: "upstream_unavailable" });
    expect(upserts[0]).toMatchObject({ table: "catalog_barcode_lookups", rows: { gtin14: GTIN, status: "error" } });
  }));
  it.each([
    ["readback misses", false, false],
    ["readback exists (no second sweep)", true, true],
  ])("answers from written revision when %s", async (_l, readback, checkCalls) => {
    const { client, from } = coldClient(readback);
    const res = await resolveWith(client, vi.fn().mockResolvedValue(OFF_PRODUCT));
    expect(res.status).toBe("resolved");
    if (res.status !== "resolved") return;
    expect(res.match).toMatchObject({ revisionId: 34, description: "Pouch" });
    expect(res.cached).toBe(false);
    if (checkCalls) expect(from.mock.calls.filter(([t]) => t === "catalog_barcodes")).toHaveLength(1);
  });
});
