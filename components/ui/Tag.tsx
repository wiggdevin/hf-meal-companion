import type { HTMLAttributes, ReactNode } from "react";

export type TagTone = "neutral" | "sage" | "olive" | "yellow" | "red";
const TONES: Record<TagTone, string> = {
  neutral: "bg-charcoal/6 text-graphite", sage: "bg-sage-wash text-sage-ink",
  olive: "bg-primary text-on-primary", yellow: "bg-yellow-wash text-yellow-ink", red: "bg-red-wash text-red-ink",
};
const SIZES = { sm: "h-5 px-1.5 font-medium", md: "min-h-6 px-2.5 font-semibold" } as const;

export default function Tag({ tone = "neutral", size = "sm", className = "", children, ...rest }:
  HTMLAttributes<HTMLSpanElement> & { tone?: TagTone; size?: keyof typeof SIZES; children: ReactNode }) {
  return <span {...rest}
    className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full text-tiny leading-none ${SIZES[size]} ${TONES[tone]} ${className}`.trim()}>
    {children}
  </span>;
}
