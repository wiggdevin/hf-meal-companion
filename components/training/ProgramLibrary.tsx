"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { Equipment } from "@/lib/training/strength-program";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { activeProgramProgress } from "@/lib/training/program-client";
import { PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import MovementArt from "./MovementArt";
import ProgramSheet from "./ProgramSheet";

export type ProgramLibraryProps = {
  h: AccountHandle;
  activeProgram: ProgramDoc | null;
  onOpenBuilder: () => void;
  onProgramCommitted?: (doc: ProgramDoc) => void;
  onStartDay?: (day: ProgramDayDoc, equipment: Equipment) => void;
};

/**
 * Curated cover-art program library (Blueprint §2.3): 2-up on wide screens, 1-up on mobile,
 * with a "Help me pick" entry into the 3-step AI Program Builder.
 */
export default function ProgramLibrary({
  h,
  activeProgram,
  onOpenBuilder,
  onProgramCommitted,
  onStartDay,
}: ProgramLibraryProps) {
  const [selected, setSelected] = useState<ProgramTemplate | null>(null);
  const progress = activeProgram ? activeProgramProgress(activeProgram, todayIso()) : null;

  return (
    <section aria-label="Program library" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="train-mono-overline m-0">TRAINING / PROGRAMS</p>
          <h2 className="m-0 text-title font-semibold text-charcoal">Curated programs</h2>
        </div>
        <Button variant="secondary" size="sm" onClick={onOpenBuilder}>
          Help me pick
        </Button>
      </div>

      <div className="train-program-grid">
        {PROGRAM_LIBRARY.map((template) => {
          const isActive = activeProgram?.templateId === template.id;
          const equipLine = template.equipment.length === 2
            ? "Dumbbells or bodyweight"
            : template.equipment[0] === "dumbbells"
              ? "Dumbbells"
              : "Bodyweight";
          return (
            <button
              key={template.id}
              type="button"
              className="train-program-card"
              data-active={isActive ? "true" : undefined}
              onClick={() => setSelected(template)}
            >
              <div className="train-program-card-art">
                <span className="glass-pill glass-pill-compact">{template.badge}</span>
                <MovementArt exercise={template.coverExercise} size="lg" decorative />
              </div>
              <div className="train-program-card-body">
                <p className="train-mono-meta m-0">
                  {`${template.weeks} WEEKS · ${template.defaultDays} DAYS · ${template.minutesRange}`}
                </p>
                <h3 className="m-0 text-body-md font-semibold">{template.name}</h3>
                <p className="m-0 text-caption opacity-70">{template.tagline}</p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-tiny opacity-70">
                  <span>{`${template.level} · ${equipLine}`}</span>
                  {isActive && progress && (
                    <span className="train-active-badge">
                      {`Week ${progress.week} of ${activeProgram.weeks}`}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <ProgramSheet
          h={h}
          template={selected}
          onClose={() => setSelected(null)}
          onCommitted={onProgramCommitted}
          onStartDay={onStartDay}
        />
      )}
    </section>
  );
}
