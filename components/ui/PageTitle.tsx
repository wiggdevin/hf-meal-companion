"use client";
import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";

export type PageTitleBack = { href: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void };
export default function PageTitle({ eyebrow, title, trailing, back }: {
  eyebrow?: ReactNode; title: ReactNode; trailing?: ReactNode; back?: PageTitleBack;
}) {
  return <header className="jados-title flex min-h-11 items-end justify-between gap-3 px-1">
    <div className="flex min-w-0 flex-col">
      {back && <Link href={back.href} onClick={back.onClick}
        className="tap -ml-1 inline-flex min-h-11 items-center gap-1 self-start px-1 text-caption font-medium text-primary">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>{back.label}</Link>}
      {eyebrow && <p className="m-0 text-overline uppercase text-muted">{eyebrow}</p>}
      <h1 className="m-0 font-display text-heading font-bold leading-[34px] tracking-[-0.01em] text-charcoal">{title}</h1>
    </div>{trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
  </header>;
}
