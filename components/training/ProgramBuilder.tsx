"use client";

export interface ProgramBuilderProps {
  variant: "sheet" | "inline";
  source?: { title?: string };
  onDone?: () => void;
  onClose?: () => void;
}

/** Shared foundation interface stub; replaced by the full 3-step AI Program Builder in Track 1. */
export default function ProgramBuilder({ variant, source, onClose }: ProgramBuilderProps) {
  return (
    <section
      aria-label="Build a training program"
      data-program-builder-variant={variant}
      className="surface flex flex-col gap-3 p-4"
    >
      <p className="m-0 text-overline uppercase text-muted">Program builder</p>
      <h2 className="m-0 text-title font-semibold">
        {source?.title ? `Build a program from ${source.title}` : "Build a training program"}
      </h2>
      {onClose && (
        <button type="button" onClick={onClose} className="btn-secondary min-h-11 px-4">
          Close
        </button>
      )}
    </section>
  );
}
