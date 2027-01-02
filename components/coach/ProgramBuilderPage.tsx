"use client";
import Sheet from "@/components/Sheet";
import ProgramBuilder from "@/components/training/ProgramBuilderLoader";
import type { BuilderSessionState, ProgramBuilderSource } from "@/lib/coach/program-intent";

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
