/** Open Food Facts provider client and shared allowlisted provider-fetch helper. */
import { providerCode } from "@/lib/barcode/gtin";

export const OFF_HOST = "world.openfoodfacts.org";
export const OFF_USER_AGENT = "MealCompanion/0.1 (+https://zerosumsolutions.com)";
export const PROVIDER_TIMEOUT_MS = 5000;
export const OFF_FIELDS = [
  "nutriments", "serving_quantity", "serving_size", "product_name", "brands",
  "quantity", "ingredients_text", "allergens_tags", "traces_tags", "categories_tags",
] as const;

export type ProviderFailure = { status: number | "timeout" };
export type OffNutriments = Record<string, number | string | undefined>;
export type OffProduct = {
  product_name?: string; brands?: string; quantity?: string; serving_size?: string;
  serving_quantity?: number | string; ingredients_text?: string; allergens_tags?: string[];
  traces_tags?: string[]; categories_tags?: string[]; nutriments?: OffNutriments;
};

export const isProviderFailure = (r: unknown): r is ProviderFailure =>
  typeof r === "object" && r !== null && "status" in r;

export async function fetchProviderJson<T>(
  url: string, host: string, headers: Record<string, string>,
  deps: { fetchFn?: typeof fetch; signal?: AbortSignal } = {},
): Promise<{ ok: true; data: T } | { ok: false; failure: ProviderFailure }> {
  if (new URL(url).host !== host) return { ok: false, failure: { status: 400 } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (deps.signal) {
    if (deps.signal.aborted) controller.abort();
    else deps.signal.addEventListener("abort", onCallerAbort, { once: true });
  }
  let res: Response;
  try {
    res = await (deps.fetchFn ?? fetch)(url, { signal: controller.signal, redirect: "error", cache: "no-store", headers });
  } catch { return { ok: false, failure: { status: "timeout" } }; }
  finally { clearTimeout(timer); deps.signal?.removeEventListener("abort", onCallerAbort); }
  if (res.status !== 200) return { ok: false, failure: { status: res.status } };
  try { return { ok: true, data: (await res.json()) as T }; } catch { return { ok: false, failure: { status: 502 } }; }
}

export async function fetchOffProduct(
  gtin14: string, deps: { fetchFn?: typeof fetch; signal?: AbortSignal } = {},
): Promise<OffProduct | ProviderFailure> {
  const url = `https://${OFF_HOST}/api/v2/product/${providerCode(gtin14)}.json?fields=${OFF_FIELDS.join(",")}`;
  const res = await fetchProviderJson<{ status?: number; product?: OffProduct }>(
    url, OFF_HOST, { "user-agent": OFF_USER_AGENT, accept: "application/json" }, deps,
  );
  if (!res.ok) return res.failure;
  return res.data.status === 1 && res.data.product ? res.data.product : { status: 404 };
}
