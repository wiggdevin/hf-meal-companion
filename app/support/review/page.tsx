import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import SupportInbox from "@/components/support/SupportInbox";
import { pageUserId } from "@/lib/server/page-user";
import { isSupportReviewer } from "@/lib/server/support/inbox";

const forReviewer = cache(async () => isSupportReviewer(await pageUserId(await headers()) ?? ""));
export const generateMetadata = async (): Promise<Metadata> => (await forReviewer() ? { title: "Messages" } : {});

/** For the reviewers; for anyone else there is no such page. It holds no message: the route checks again before it sends one. */
export default async function SupportReviewPage() {
  if (!await forReviewer()) notFound();
  return <SupportInbox />;
}
