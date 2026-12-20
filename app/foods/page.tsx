import FoodsTabs from "@/components/FoodsTabs";
import { APP_NAME } from "@/lib/brand";
export const metadata = { title: `Foods — ${APP_NAME}` };
export default function FoodsPage() {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8"><FoodsTabs /></main>;
}
