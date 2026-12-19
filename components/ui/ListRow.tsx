import type { ReactNode } from "react";

export default function ListRow({ title, meta, trailing, onClick, truncate = false, className = "" }: {
  title: ReactNode; meta?: ReactNode; trailing?: ReactNode; onClick?: () => void; truncate?: boolean; className?: string;
}) {
  const fit = truncate ? "truncate" : "break-words", classes = `list-row flex min-h-12 w-full items-center gap-3 px-3 py-2 ${className}`.trim();
  const body = <><span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
    <span className={`${fit} text-[16px] font-medium text-charcoal`}>{title}</span>
    {meta && <span className={`${fit} text-tiny text-muted`}>{meta}</span>}</span>
    {trailing && <span className="shrink-0 text-tiny text-muted">{trailing}</span>}</>;
  return onClick ? <button type="button" onClick={onClick} className={`tap ${classes}`}>{body}</button> : <div className={classes}>{body}</div>;
}
