/** Onboarding v2 beats: the question line every question-set beat opens with, and its plain
 *  follow-up line. Cream on the `.matte` shell through the text roles. */
import type { ReactNode } from "react";

export function BeatQuestion({ id, children }: { id?: string; children: ReactNode }) {
  // A heading, so the arriving beat's focus (BeatLayer's "h1, h2, h3, legend") lands on its question.
  return <h2 id={id} className="m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal">{children}</h2>;
}

export function BeatNote({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return <p role={live ? "status" : undefined} className="m-0 text-caption text-graphite">{children}</p>;
}
