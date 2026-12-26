"use client";
import dynamic from "next/dynamic";
import Sheet from "@/components/Sheet";
import type { BuilderSessionState, ProgramBuilderSource } from "@/lib/coach/program-intent";

const ProgramBuilder = dynamic(() => import("@/components/training/ProgramBuilder"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Loading program builder…</p>,
});

/** The program builder, as a page of Dash over the conversation. It closes once the program is added, and the chat says what changed. */
export default function ProgramBuilderPage({ threadId, source, onDone, onClose }: {
  threadId: string | null; source?: ProgramBuilderSource; onDone: (undo: BuilderSessionState["undo"]) => void; onClose: () => void;
}) {
  return <Sheet title="Build a program" onClose={onClose}>
    <div data-program-builder-slot="open" data-thread-id={threadId ?? "new"}>
      <ProgramBuilder variant="page" source={source} onDone={onDone} />
    </div>
  </Sheet>;
}
