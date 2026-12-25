import type { Metadata } from "next";
import ChefReview from "@/components/chefs/ChefReview";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Check chefs — ${APP_NAME}` };
export default function ChefReviewPage() { return <ChefReview />; }
