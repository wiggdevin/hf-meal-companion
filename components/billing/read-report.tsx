"use server";

import { headers } from "next/headers";
import type { ReactNode } from "react";
import { GET } from "@/app/api/reports/advanced/route";
import ReportBody from "@/components/billing/ReportBody";
import { reportProblem } from "@/components/billing/ReportViews";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import type { AdvancedReport } from "@/lib/server/reports/advanced";

/**
 * The advanced report, drawn on the server so that its markup adds nothing to what the phone downloads. The browser can
 * call this with any arguments, so it decides nothing itself: it hands them to `GET /api/reports/advanced`, which checks
 * the switch, the session, the account, the rate limit, the paid feature and the date, in that order.
 */
export async function readReport(userId: string, today: string, metric: boolean): Promise<ReactNode> {
  let status = 503;
  try {
    const asked = new Headers(await headers());
    asked.set(ACCOUNT_HEADER, String(userId));
    const url = new URL("/api/reports/advanced", "http://localhost");
    url.searchParams.set("date", String(today));
    const res = await GET(new Request(url, { headers: asked }));
    if (res.ok) return <ReportBody report={await res.json() as AdvancedReport} metric={metric === true} />;
    status = res.status;
  } catch { /* The route logs its own failures. Nothing about the account is repeated here. */ }
  return reportProblem(status);
}
