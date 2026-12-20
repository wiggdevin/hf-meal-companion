"use client";
import { createContext, useContext, useId, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";

export type CardFrameSize = "sm" | "md" | "lg";
export type CardFrameLevel = "auto" | "raised" | "inset";
export type CardFrameTone = "ivory" | "recess" | "olive" | "ink";
export type CardFace = "raised" | "inset" | "olive" | "ink" | "ink-inset";
export type CardTone = { depth: number; face: CardFace | null };
export type CardFrameProps = {
  as?: "section" | "div" | "article" | "li"; size?: CardFrameSize; level?: CardFrameLevel; tone?: CardFrameTone;
  title?: ReactNode; titleAs?: "h2" | "h3"; meta?: ReactNode; aside?: ReactNode; footer?: ReactNode;
  onClick?: () => void; className?: string; children?: ReactNode;
} & Pick<HTMLAttributes<HTMLElement>, "aria-label" | "aria-labelledby" | "id">;

export const CardToneContext = createContext<CardTone>({ depth: -1, face: null });
const SIZE: Record<CardFrameSize, string> = { sm: "text-body font-semibold", md: "text-body font-semibold", lg: "text-title font-display" };
// .card-olive paints the primary fill (--grad-ink); its text uses text-on-primary.
const TONE_CLASS: Record<CardFace, string> = {
  raised: "card-ivory", inset: "card-recess", olive: "card-olive", ink: "card-ink matte", "ink-inset": "card-ink-inset matte",
};
const STEP: Record<CardFace, CardFace> = { raised: "inset", inset: "raised", olive: "raised", ink: "ink-inset", "ink-inset": "ink" };
export function resolveCardFace({ level = "auto", tone, parent, depth }: {
  level?: CardFrameLevel; tone?: CardFrameTone; parent: CardFace | null; depth: number;
}): CardFace {
  if (tone === "olive") return "olive";
  let req: CardFace = tone === "ink" ? "ink" : tone === "ivory" ? "raised" : tone === "recess" ? "inset"
    : level === "raised" ? "raised" : level === "inset" ? "inset"
    : depth === 0 || parent === null || parent === "olive" ? "raised" : STEP[parent];
  if (parent === "ink" || parent === "ink-inset") req = req === "raised" ? "ink" : req === "inset" ? "ink-inset" : req;
  return parent === req ? STEP[req] : req;
}

export default function CardFrame({ as: Tag = "div", size = "md", level = "auto", tone, title, titleAs: Title = "h2", meta,
  aside, footer, onClick, className = "", children, id, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy }: CardFrameProps) {
  const parent = useContext(CardToneContext), titleId = useId(), depth = parent.depth + 1;
  if (depth >= 3 && process.env.NODE_ENV !== "production") {
    throw new Error("CardFrame: no fourth level. A card three deep inside cards is not allowed (DESIGN.md §Elevation).");
  }
  const face = resolveCardFace({ level, tone, parent: parent.face, depth });
  const ink = face === "olive" ? "text-on-primary" : "text-charcoal", metaInk = face === "olive" ? "text-on-primary" : "text-muted";
  const shell = depth === 0 && face !== "inset", pressable = onClick ? "min-h-11 cursor-pointer" : "";
  const a11y = {
    id, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy ?? (title !== undefined && !ariaLabel ? titleId : undefined),
    ...(onClick ? { role: "button" as const, tabIndex: 0, onClick,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onClick(); }
      } } : {}),
  };
  const faceClass = ["surface", `card-${size}`, TONE_CLASS[face], "flex flex-col", depth > 0 ? "card-e0" : "",
    shell ? "" : pressable, shell ? "" : className].filter(Boolean).join(" ");
  const head = title !== undefined || meta !== undefined || aside !== undefined ? (
    <div className="jados-card-head flex min-w-0 items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        {title !== undefined && <Title id={titleId} className={`m-0 ${SIZE[size]} ${ink}`}>{title}</Title>}
        {meta !== undefined && <p className={`m-0 truncate text-caption ${metaInk}`}>{meta}</p>}
      </div>
      {aside !== undefined && <div className={`flex shrink-0 items-center ${ink}`}>{aside}</div>}
    </div>) : null;
  const body = <CardToneContext.Provider value={{ depth, face }}>
    {head}{children}{footer !== undefined && <div className="flex flex-wrap items-center gap-2">{footer}</div>}
  </CardToneContext.Provider>;
  return shell ? <Tag className={`shell block w-full ${pressable} ${className}`.replace(/\s+/g, " ").trim()} {...a11y}>
    <div className={faceClass}>{body}</div></Tag> : <Tag className={faceClass} {...a11y}>{body}</Tag>;
}
