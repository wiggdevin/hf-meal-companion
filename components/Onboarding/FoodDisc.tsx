"use client";

import { Check } from "lucide-react";
import Button, { type ButtonVariant } from "@/components/ui/Button";
import { foodDiscArtUrl } from "./food-disc-art";

export default function FoodDisc({ id, shortName, label, pressed, variant, size = "md", onToggle }: {
  id: string; shortName: string; label: string; pressed: boolean; variant: ButtonVariant; size?: "md" | "sm"; onToggle: () => void;
}) {
  const art = foodDiscArtUrl(id);
  return <Button aria-label={label} aria-pressed={pressed} variant={variant}
    className="h-auto w-auto flex-col gap-1 rounded-2xl p-1" onClick={onToggle}>
    <span className="flex flex-col items-center gap-1">
      <span className={`relative inline-flex ${size === "md" ? "size-24" : "size-16"}`}>
        <span className={`h-full w-full overflow-hidden rounded-full bg-[rgb(var(--ink-rgb)/0.08)] ${pressed ? "ring-[3px] ring-[rgb(var(--ink-rgb)/0.85)]" : ""}`}>
          {art
            /* eslint-disable-next-line @next/next/no-img-element -- art host uses local manifest URLs */
            ? <img src={art} alt="" className="h-full w-full object-cover" />
            : <span className="flex h-full w-full items-center justify-center whitespace-normal text-center text-tiny leading-tight">{shortName}</span>}
        </span>
        {pressed && <span aria-hidden="true" data-loved-badge="true"
          className="absolute -right-1 -top-1 flex size-6 items-center justify-center rounded-full text-on-primary [background:var(--grad-ink)]">
          <Check size={14} strokeWidth={3} />
        </span>}
      </span>
      {art && <span className="line-clamp-2 whitespace-normal text-tiny leading-tight">{shortName}</span>}
    </span>
  </Button>;
}
