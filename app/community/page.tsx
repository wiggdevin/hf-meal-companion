import type { Metadata } from "next";
import "@/app/jados-community.css";
import HeaderAvatar from "@/components/HeaderAvatar";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Community — ${APP_NAME}` };
export default function CommunityPage() {
  return (
    <div className="community-page relative mx-auto w-full max-w-md">
      <div className="community-profile community-profile-offset absolute right-5 z-10"><HeaderAvatar /></div>
      <CommunityWorkspace />
    </div>
  );
}
