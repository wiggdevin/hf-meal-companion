"use client";
import type { ReactNode } from "react";
// Settings and the agent's page share these. Loaded with their layout they ship once, not once per page.
import "@/components/settings/use-settings-controller";
import "@/components/settings/use-settings-write";
import "@/components/settings/goal-copy";
import "@/components/settings/SettingsRow";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
