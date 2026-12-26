import "server-only";
import type { ProviderPrice } from "@/lib/billing/contracts";
import { BillingProviderError, stripeProvider } from "@/lib/server/billing/stripe";

type ReadPrice = (priceRef: string) => Promise<ProviderPrice>;
type Entry = { text: Promise<string | null>; until: number };

const KEEP_MS = 10 * 60_000;
/** A failure is kept too, for less time: the page is public, so each visit must not become a call. */
const RETRY_MS = 30_000;
/** The page does not wait longer. The read goes on and serves the next visitor. */
const WAIT_MS = 2_500;
const kept = new Map<string, Entry>();

/** Such as "$1.00 per month". Null for a currency whose minor unit is not known here to be a hundredth. */
export function priceText({ amountMinor, currency, interval, intervalCount }: ProviderPrice): string | null {
  if (currency !== "USD") return null;
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amountMinor / 100);
  return `${amount} ${intervalCount === 1 ? `per ${interval}` : `every ${intervalCount} ${interval}s`}`;
}

/** What the plan costs, in words, or null when that cannot be said right now. Never throws. */
export async function planPrice(
  priceRef: string, read: ReadPrice = (ref) => stripeProvider().price(ref), now: () => number = Date.now,
): Promise<string | null> {
  let entry = kept.get(priceRef);
  if (!entry || entry.until <= now()) {
    const fresh: Entry = { text: Promise.resolve(null), until: now() + KEEP_MS };
    fresh.text = (async () => priceText(await read(priceRef)))().catch((e: unknown) => {
      fresh.until = now() + RETRY_MS;
      console.error("[billing] price not read", e instanceof BillingProviderError ? e.code : "unexpected");
      return null;
    });
    kept.set(priceRef, entry = fresh);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); });
  try { return await Promise.race([entry.text, late]); } finally { clearTimeout(timer); }
}
export const forgetPlanPrices = (): void => kept.clear();
