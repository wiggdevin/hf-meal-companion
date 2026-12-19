"use client";

import { PROFILE_READ_ERROR } from "@/lib/body-profile-client";
import Notice from "@/components/ui/Notice";

export default function ProfileReadAlert({ onRetry, pad = false }: { onRetry: () => void; pad?: boolean }) {
  return <Notice tone="error" title={PROFILE_READ_ERROR} className={pad ? "px-1" : ""} action={{ label: "Try again", onClick: onRetry }} />;
}
