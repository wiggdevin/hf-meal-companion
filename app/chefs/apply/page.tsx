import type { Metadata } from "next";
import ChefApply from "@/components/chefs/ChefApply";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Cook for others — ${APP_NAME}` };
export default function ChefApplyPage() { return <ChefApply />; }
