import type { Metadata } from "next";
import ShopView from "@/app/shop/ShopView";
import { APP_NAME } from "@/lib/brand";
import { krogerConfig } from "@/lib/server/kroger";
export const metadata: Metadata = { title: `Shop — ${APP_NAME}` };
export default function ShopPage() {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8"><ShopView kroger={krogerConfig() !== null} /></main>;
}
