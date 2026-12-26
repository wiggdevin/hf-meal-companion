import type { Metadata } from "next";
import ChefDirectory from "@/components/chefs/ChefDirectory";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Chefs — ${APP_NAME}` };
export default function ChefsRoute() { return <ChefDirectory />; }
