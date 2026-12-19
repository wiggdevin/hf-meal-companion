import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchFdcBranded } from "@/lib/catalog/fdc";
import { jsonRes, mockFetch } from "./_helpers";

const FOOD = {
  fdcId: 123456, description: "DARK CHOCOLATE NUTS & SEA SALT", brandName: "KIND",
  gtinUpc: "0602652171000", foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 560 }],
};
const call = (fetchFn: typeof fetch) => fetchFdcBranded("00602652171000", { fetchFn });
afterEach(() => { delete process.env.FDC_API_KEY; vi.restoreAllMocks(); });

describe("fetchFdcBranded", () => {
  it("sends x-api-key header without calling out when unset, filters GTIN, and maps errors", async () => {
    delete process.env.FDC_API_KEY;
    const idle = vi.fn();
    expect(await call(idle as unknown as typeof fetch)).toEqual({ status: 401 });
    expect(idle).not.toHaveBeenCalled();

    process.env.FDC_API_KEY = "test-key";
    const fetchFn = vi.fn().mockResolvedValue(jsonRes({ foods: [FOOD] }));
    expect(await call(fetchFn as unknown as typeof fetch)).toEqual(FOOD);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.nal.usda.gov/fdc/v1/foods/search?query=0602652171000&dataType=Branded&pageSize=5");
    expect([(init.headers as Record<string, string>)["x-api-key"], init.redirect]).toEqual(["test-key", "error"]);
    expect(url).not.toContain("api_key");

    const other = { ...FOOD, fdcId: 9, gtinUpc: "4006381333931" };
    expect(await call(mockFetch(jsonRes({ foods: [other, FOOD] })))).toEqual(FOOD);
    expect(await call(mockFetch(jsonRes({ foods: [] })))).toEqual({ status: 404 });
    expect(await call(vi.fn().mockRejectedValue(new Error("aborted")) as unknown as typeof fetch)).toEqual({ status: "timeout" });
    expect(await call(mockFetch(new Response("", { status: 429 })))).toEqual({ status: 429 });
  });
});
