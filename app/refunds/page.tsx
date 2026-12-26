import type { Metadata } from "next";
import { notFound } from "next/navigation";
import RefundPolicy from "@/components/billing/RefundPolicy";
import { membershipEnabled } from "@/lib/billing/config";

export const metadata: Metadata = { title: "Refunds" };
export const dynamic = "force-dynamic";

export default function RefundsPage() {
  if (!membershipEnabled()) notFound();
  return <RefundPolicy />;
}
