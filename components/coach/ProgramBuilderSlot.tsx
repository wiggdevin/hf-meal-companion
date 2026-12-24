"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import type { BuilderSessionState, ProgramBuilderSource } from "@/lib/coach/program-intent";
const DynamicProgramBuilder = dynamic(() => import("@/components/training/ProgramBuilder"), {
  ssr: false, loading: () => <div className="coach-builder-loading" role="status">Loading program builder…</div>,
});
export type ProgramBuilderSlotProps = {
  threadId: string | null; open: boolean; done?: boolean; undone?: boolean; partly?: boolean; source?: ProgramBuilderSource; note?: string;
  onDone: (undo: BuilderSessionState["undo"]) => void; onUndo?: () => void | Promise<void>; onReopen?: () => void; onClose: () => void;
};
const Outcome = ({ label, slot, threadId, overline, title, body, children }: {
  label: string; slot: "done" | "undone"; threadId: string | null; overline: string; title: string; body: string; children: ReactNode;
}) => <section aria-label={label} data-program-builder-slot={slot} data-thread-id={threadId ?? "new"} className="coach-builder-slot">
  <p className="coach-builder-done-overline">{overline}</p>
  <h2 tabIndex={-1} className="m-0 mt-1 text-title font-semibold outline-none">{title}</h2>
  <p role="status" className="m-0 mt-1 text-caption text-muted">{body}</p>
  <div className="coach-builder-actions">{children}</div>
</section>;
const UndoChange = ({ onUndo }: { onUndo: () => void | Promise<void> }) => {
  const { status, run } = useButtonStatus(), card = useRef<HTMLElement | null>(null), button = useRef<HTMLButtonElement | null>(null);
  // The button goes away once Undo has answered. A keyboard that was on it moves to the card's new title.
  useEffect(() => () => {
    if (document.activeElement === document.body) card.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, []);
  // It stays when Undo can be tried again. It was off while Undo ran, so the keyboard needs to come back to it.
  useEffect(() => { if (status === "error" && document.activeElement === document.body) button.current?.focus({ preventScroll: true }); }, [status]);
  return <Button variant="secondary" size="sm" status={status} confirmLabel="Undone" errorLabel="Try again"
    onClick={(e) => { button.current = e.currentTarget; card.current = e.currentTarget.closest("section"); void run(async () => onUndo()); }}>Undo change</Button>;
};
export default function ProgramBuilderSlot({
  threadId, open, done = false, undone = false, partly = false, source, note, onDone, onUndo, onReopen, onClose,
}: ProgramBuilderSlotProps) {
  if (!open) return null;
  const closeBtn = <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>;
  if (undone) return <Outcome label={partly ? "Training program partly undone" : "Training program undone"} slot="undone"
    threadId={threadId} overline="Weekly program" title={partly ? "Change partly undone" : "Change undone"}
    body={note ?? "Your previous schedule is restored."}>
    {onReopen && <Button variant="secondary" size="sm" onClick={onReopen}>Build again</Button>}{closeBtn}
  </Outcome>;
  if (done) return <Outcome label="Training program added" slot="done" threadId={threadId} overline="✓ Weekly program"
    title="Added to your week" body={note ?? "Your training week is ready to review or start in Train."}>
    {onUndo && <UndoChange onUndo={onUndo} />}
    <Link href="/train" className={buttonClasses({ variant: "primary", size: "sm" })}>Open in Train ›</Link>{closeBtn}
  </Outcome>;
  return <div data-program-builder-slot="open" data-thread-id={threadId ?? "new"} className="coach-builder-slot">
    <DynamicProgramBuilder variant="inline" source={source} onDone={onDone} onClose={onClose} />
  </div>;
}
