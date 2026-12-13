import type { Metadata } from "next";
import ShopView from "@/app/shop/ShopView";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Shop — ${APP_NAME}` };

export default function ShopPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 pb-8"
      style={{ paddingTop: "calc(var(--safe-top) + 20px)" }}>
      <ShopView />
    </main>
  );
}
