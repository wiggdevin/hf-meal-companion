"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { ActionFeedbackPhase } from "@/components/ui/ActionFeedback";

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "ghost" | "danger" | "outline" | "quiet" | "icon";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonStatus = "idle" | "pending" | "success" | "error";
const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "btn-primary", secondary: "btn-secondary", outline: "btn-secondary",
  tertiary: "btn-tertiary", quiet: "btn-tertiary", ghost: "btn-ghost", danger: "btn-danger", icon: "btn-primary",
};
const statusOf = (p: ActionFeedbackPhase | undefined | string): ButtonStatus =>
  p === "pending" ? "pending" : p === "success" || p === "changed" ? "success" : p === "failed" ? "error" : "idle";
export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  variant?: ButtonVariant; size?: ButtonSize; shape?: "pill" | "circle"; block?: boolean; status?: ButtonStatus;
  confirmLabel?: string; errorLabel?: string; leading?: ReactNode; children?: ReactNode; "data-feedback-state"?: string;
};
const Tick = () => <svg className="btn-tick" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none"
  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
  <path d="M3.5 8.4 6.6 11.4 12.5 4.8" pathLength={1} /></svg>;
export const buttonClasses = ({ variant = "secondary", size = "md", shape, block = false, className = "" }: {
  variant?: ButtonVariant; size?: ButtonSize; shape?: "pill" | "circle"; block?: boolean; className?: string;
} = {}) => ["btn", VARIANT_CLASS[variant], `btn-${size}`, shape === "circle" || variant === "icon" ? "btn-circle" : "",
  block ? "btn-block" : "", className].filter(Boolean).join(" ");

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = "secondary", size = "md", shape, block = false, status, confirmLabel = "Done", errorLabel,
  leading, className = "", type = "button", children, disabled, ...rest
}, ref) {
  const circle = shape === "circle" || variant === "icon", shown = status ?? statusOf(rest["data-feedback-state"]);
  const busy = shown === "pending", tracks = status !== undefined || "data-feedback-state" in rest;
  const button = <button ref={ref} type={type} className={buttonClasses({ variant, size, shape, block, className })}
    data-status={shown === "idle" ? undefined : shown} aria-busy={busy || undefined} disabled={disabled || busy} {...rest}>
    <span className="btn-stack">
      <span className="btn-label">{leading}{children}</span>
      {busy && <span className="btn-dots" aria-hidden="true"><span /><span /><span /></span>}
      {tracks && !circle && <span className="btn-confirm" aria-hidden="true"><Tick />{confirmLabel}</span>}
      {tracks && !circle && errorLabel && <span className="btn-error" aria-hidden="true">{errorLabel}</span>}
    </span>
    {tracks && circle && <span className="btn-circle-tick" aria-hidden="true"><Tick /></span>}
  </button>;
  return !tracks ? button : <>{button}<span className="sr-only" role="status" aria-live="polite">
    {shown === "success" ? confirmLabel : shown === "error" ? (errorLabel ?? "That did not work.") : ""}</span></>;
});
export default Button;
