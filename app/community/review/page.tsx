import type { Metadata } from "next";
import ReportReview from "@/components/social/ReportReview";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Reports — ${APP_NAME}` };
export default function CommunityReviewPage() { return <ReportReview />; }
