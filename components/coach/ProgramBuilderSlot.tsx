"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import Button, { buttonClasses } from "@/components/ui/Button";
import type { ProgramBuilderSource } from "@/lib/coach/program-intent";

const DynamicProgramBuilder = dynamic(
  () => import("@/components/training/ProgramBuilder"),
  {
    ssr: false,
    loading: () => (
      <div className="coach-builder-loading" role="status">
        Loading program builder…
      </div>
    ),
  },
);

export type ProgramBuilderSlotProps = {
  threadId: string | null;
  open: boolean;
  done?: boolean;
  undone?: boolean;
  source?: ProgramBuilderSource;
  onDone: () => void;
  onUndo?: () => void;
  onReopen?: () => void;
  onClose: () => void;
};

/**
 * Inline client slot that lazy-loads Track 1's ProgramBuilder inside /coach and ChatOverlay.
 * Keeps `/` first-load bundle flat and writes nothing before explicit user confirmation.
 */
export default function ProgramBuilderSlot({
  threadId,
  open,
  done = false,
  undone = false,
  source,
  onDone,
  onUndo,
  onReopen,
  onClose,
}: ProgramBuilderSlotProps) {
  if (!open) return null;

  if (undone) {
    return (
      <section
        aria-label="Training program undone"
        data-program-builder-slot="undone"
        data-thread-id={threadId ?? "new"}
        className="coach-builder-slot"
      >
        <p className="coach-builder-done-overline">Weekly program</p>
        <h2 className="m-0 mt-1 text-title font-semibold">Change undone</h2>
        <p className="m-0 mt-1 text-caption text-muted">
          Your previous schedule is restored. Nothing new was added.
        </p>
        <div className="coach-builder-actions">
          {onReopen && (
            <Button variant="secondary" size="sm" onClick={onReopen}>
              Build again
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </section>
    );
  }

  if (done) {
    return (
      <section
        aria-label="Training program added"
        data-program-builder-slot="done"
        data-thread-id={threadId ?? "new"}
        className="coach-builder-slot"
      >
        <p className="coach-builder-done-overline">✓ Weekly program</p>
        <h2 className="m-0 mt-1 text-title font-semibold">Added to your week</h2>
        <p className="m-0 mt-1 text-caption text-muted">
          Your training week is ready to review or start in Train.
        </p>
        <div className="coach-builder-actions">
          {onUndo && (
            <Button variant="secondary" size="sm" onClick={onUndo}>
              Undo change
            </Button>
          )}
          <Link href="/train" className={buttonClasses({ variant: "primary", size: "sm" })}>
            Open in Train ›
          </Link>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div
      data-program-builder-slot="open"
      data-thread-id={threadId ?? "new"}
      className="coach-builder-slot"
    >
      <DynamicProgramBuilder
        variant="inline"
        source={source}
        onDone={onDone}
        onClose={onClose}
      />
    </div>
  );
}
