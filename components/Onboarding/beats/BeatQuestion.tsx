import type { ReactNode } from "react";

export const BeatQuestion = ({ id, children }: { id?: string; children: ReactNode }) => (
  <h2 id={id} className="m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal">{children}</h2>
);
export const BeatNote = ({ children, live = false }: { children: ReactNode; live?: boolean }) => (
  <p role={live ? "status" : undefined} className="m-0 text-caption text-graphite">{children}</p>
);
