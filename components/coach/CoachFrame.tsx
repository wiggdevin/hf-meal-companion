"use client";
import type { ReactNode } from "react";
/** Header, transcript and what sits above the ask box, filling whatever holds it. */
export default function CoachFrame({ header, transcript, composer }: { header?: ReactNode; transcript: ReactNode; composer?: ReactNode }) {
  return <div data-testid="coach-shell" className="flex h-full flex-col overflow-hidden">
    {header != null && header !== false && <header className="shrink-0">{header}</header>}{transcript}
    {composer && <div className="shrink-0">{composer}</div>}
  </div>;
}
