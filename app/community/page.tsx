import type { Metadata } from "next";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Community — ${APP_NAME}`,
};

export default function CommunityPage() {
  return <CommunityWorkspace />;
}
