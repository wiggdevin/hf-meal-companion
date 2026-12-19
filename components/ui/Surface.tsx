import type { ReactNode } from "react";

export default function Surface({ variant = "card", nested = false, className = "", children }: {
  variant?: "card" | "panel" | "sheet"; nested?: boolean; className?: string; children: ReactNode;
}) {
  if (variant === "card") {
    return nested ? <div className={`surface card-recess ${className}`.trim()}>{children}</div>
      : <div className="shell w-full"><div className={`surface ${className}`.trim()}>{children}</div></div>;
  }
  return <div className={`${variant === "panel" ? "olive-panel" : "sheet-surface"} ${className}`.trim()}>{children}</div>;
}
