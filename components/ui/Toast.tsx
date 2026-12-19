import type { ReactNode } from "react";

export default function Toast({ children, className = "", role = "status" }: {
  children: ReactNode; className?: string; role?: "status" | "alert";
}) {
  return <div role={role} aria-live={role === "alert" ? "assertive" : "polite"} aria-atomic="true"
    className={`toast pill-in inline-flex min-h-11 items-center px-4 text-caption text-charcoal ${className}`.trim()}>{children}</div>;
}
