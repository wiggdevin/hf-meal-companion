import { describe, expect, it, vi } from "vitest";
import { fetchOffProduct, isProviderFailure, OFF_FIELDS, OFF_USER_AGENT } from "@/lib/catalog/off";
import { GTIN, jsonRes, mockFetch } from "./_helpers";

const PRODUCT = { product_name: "Dark chocolate bar", brands: "Kind", nutriments: { "energy-kcal_100g": 560 } };
const call = (fetchFn: typeof fetch) => fetchOffProduct(GTIN, { fetchFn });

describe("fetchOffProduct", () => {
  it("requests the exact reviewed field list and handles error arms", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonRes({ status: 1, product: PRODUCT }));
    expect(await call(fetchFn as unknown as typeof fetch)).toEqual(PRODUCT);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://world.openfoodfacts.org/api/v2/product/4006381333931.json?fields=${OFF_FIELDS.join(",")}`);
    expect(OFF_FIELDS).toEqual([
      "nutriments", "serving_quantity", "serving_size", "product_name", "brands",
      "quantity", "ingredients_text", "allergens_tags", "traces_tags", "categories_tags",
    ]);
    expect(OFF_FIELDS).not.toContain("image_front_url");
    expect([(init.headers as Record<string, string>)["user-agent"], init.redirect]).toEqual([OFF_USER_AGENT, "error"]);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(await call(mockFetch(jsonRes({ status: 0 })))).toEqual({ status: 404 });
    expect(await call(vi.fn().mockRejectedValue(new Error("aborted")) as unknown as typeof fetch)).toEqual({ status: "timeout" });
    expect(await call(mockFetch(new Response("<html>", { status: 200 })))).toEqual({ status: 502 });
    for (const status of [404, 429, 503]) expect(await call(mockFetch(new Response("", { status })))).toEqual({ status });
    expect([isProviderFailure({ status: 404 }), isProviderFailure(PRODUCT)]).toEqual([true, false]);
  });
});
