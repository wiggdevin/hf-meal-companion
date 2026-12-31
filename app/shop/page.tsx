import type { Metadata } from "next";
import Link from "next/link";
import ShopView from "@/app/shop/ShopView";
import { APP_NAME } from "@/lib/brand";
import { chefsOpen } from "@/lib/server/chef-partners";
import { krogerConfig } from "@/lib/server/kroger";
import { receiptScanEnabled } from "@/lib/server/receipts";
import { sharedPricesEnabled } from "@/lib/server/shared-prices";
export const metadata: Metadata = { title: `Shop — ${APP_NAME}` };
/** The way to the chefs is one quiet line, drawn on the server: the page keeps its two sections and the phone loads nothing more. */
export default function ShopPage() {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <ShopView kroger={krogerConfig() !== null} receipts={!receiptScanEnabled() ? "off" : sharedPricesEnabled() ? "shared" : "own"} />
    {chefsOpen() && <Link href="/chefs" className="tap inline-flex min-h-11 items-center self-center px-2 text-caption font-medium text-link underline underline-offset-2">Have a chef cook for you</Link>}
  </main>;
}
