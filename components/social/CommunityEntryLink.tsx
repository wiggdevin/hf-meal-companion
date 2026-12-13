"use client";

import Link from "next/link";
import { Icon } from "@/components/jados/Kit";

/** Compact 1-tap entry link from Today, Body, and Settings to the JADOS Community feed. */
export default function CommunityEntryLink({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/community"
      aria-label="Open JADOS Community"
      className="jados-community-link shell tap block w-full rounded-[24px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <span
        className={`surface flex min-h-11 w-full items-center justify-between gap-3 rounded-[24px] px-4 ${
          compact ? "py-2.5" : "py-3.5"
        }`}
      >
        <span className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-fog text-charcoal"
          >
            <Icon name="group" size={20} />
          </span>
          <span className="flex min-w-0 flex-col text-left">
            <span className="truncate text-caption font-semibold text-charcoal">
              JADOS Community
            </span>
            <span className="truncate text-tiny text-muted">
              Sweet &amp; Salty tribes · Recipes · DMs
            </span>
          </span>
        </span>
        <Icon name="arrow" size={18} />
      </span>
    </Link>
  );
}
