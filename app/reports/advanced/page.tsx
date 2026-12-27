import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BillingPage } from "@/components/billing/BillingPage";
import ReportLoader from "@/components/billing/ReportLoader";
import { reportProblem } from "@/components/billing/ReportViews";
import { readReport } from "@/components/billing/read-report";
import { membershipEnabled } from "@/lib/billing/config";

export const metadata: Metadata = { title: "Advanced report" };
export const dynamic = "force-dynamic";

/** Holds no data of the account, because the service worker keeps a copy of every page: `ReportLoader` asks for it. */
export default function AdvancedReportPage() {
  if (!membershipEnabled()) notFound();
  return <BillingPage title="Advanced report"><ReportLoader read={readReport} failed={reportProblem(503)} /></BillingPage>;
}
