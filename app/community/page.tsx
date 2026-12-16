import type { Metadata } from "next";
import "@/app/jados-community.css";
import HeaderAvatar from "@/components/HeaderAvatar";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Community — ${APP_NAME}`,
};

/**
 * The Community tab. The tab opens for everyone and gives no social access: the workspace shows a
 * person who has not joined, or who left, the private opt-in view. That view's title has no room
 * for a control, so its Profile link is drawn here; a member's is in CommunityTop, which hides this
 * one (app/jados.css).
 */
export default function CommunityPage() {
  return <div className="community-page relative mx-auto w-full max-w-md">
    <div className="community-profile community-profile-offset absolute right-5 z-10"><HeaderAvatar /></div>
    <CommunityWorkspace />
  </div>;
}
