import type { Metadata } from "next";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";
export const metadata: Metadata = { title: "Privacy" };
export default function PrivacyPage() { return <PrivacyNotice deletionEnabled={accountDeletionEnabled()} />; }
