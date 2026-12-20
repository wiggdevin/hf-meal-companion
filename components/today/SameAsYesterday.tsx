"use client";

import { useId } from "react";
import Button from "@/components/ui/Button";
import { sameAsYesterdayCopy, type YesterdayInSlot } from "@/lib/log/quick-relog";

/** One-tap "Same as yesterday" button with preview copy of included/omitted entries. */
export default function SameAsYesterday({ copy, omitted, busy, onLog }: YesterdayInSlot & { busy: boolean; onLog: () => void }) {
  const id = useId();
  if (copy.length === 0) return null;
  return <div className="flex flex-col gap-1">
    <Button block variant="tertiary" disabled={busy} aria-describedby={id} onClick={onLog}>Same as yesterday</Button>
    <p id={id} className="m-0 px-1 text-caption text-text-hint">{sameAsYesterdayCopy({ copy, omitted })}</p>
  </div>;
}
