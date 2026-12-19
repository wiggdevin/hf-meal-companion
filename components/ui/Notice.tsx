"use client";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { CloseIcon } from "@/components/ui/CloseButton";
import { spring } from "@/lib/design/motion";

export type NoticeTone = "info" | "attention" | "error" | "success" | "neutral";
const ICON = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
export const noticeRole = (tone: NoticeTone): "alert" | "status" => (tone === "error" ? "alert" : "status");

export default function Notice({ tone = "info", title, children, action, onDismiss, icon, className = "" }: {
  tone?: NoticeTone; title?: ReactNode; children?: ReactNode; onDismiss?: () => void; icon?: ReactNode; className?: string;
  action?: { label: string; ariaLabel?: string; onClick: () => void; disabled?: boolean };
}) {
  const reduce = useReducedMotion(), present = useIsPresent();
  const glyph = icon ?? (tone === "neutral"
    ? <svg {...ICON} data-notice-mark="dot"><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></svg>
    : <svg {...ICON}>{tone === "error" ? <><path d="M12 7v6" /><path d="M12 17h.01" /></>
      : tone === "attention" ? <><path d="M12 6v8" /><path d="M12 18h.01" /></>
      : tone === "success" ? <path d="m6 12.5 4 4 8-9" /> : <><path d="M12 11v6" /><path d="M12 7h.01" /></>}</svg>);
  return <motion.div role={noticeRole(tone)} aria-live={tone === "error" ? "assertive" : "polite"} aria-atomic="true"
    inert={!present} aria-hidden={present ? undefined : true} data-tone={tone}
    className={`notice flex min-w-0 items-start gap-3 p-3 ${className}`.trim()}
    initial={reduce ? false : { opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring("smooth", reduce)}>
    <span className="notice-mark mt-px" aria-hidden="true">{glyph}</span>
    <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
      {title && <p className="notice-title m-0 text-caption font-semibold">{title}</p>}
      {children && <p className="m-0 text-caption text-graphite">{children}</p>}
      {action && <button type="button" onClick={action.onClick} disabled={action.disabled} aria-label={action.ariaLabel}
        className="btn-ink tap mt-2 min-h-11 px-4 text-caption disabled:opacity-40">{action.label}</button>}
    </div>
    {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss"
      className="tap -my-2.5 -mr-2 flex size-11 shrink-0 items-center justify-center text-muted"><CloseIcon /></button>}
  </motion.div>;
}
