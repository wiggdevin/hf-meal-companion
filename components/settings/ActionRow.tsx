import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { CAPTION, ROW_TITLE } from "./settings-styles";

/** One line that leads somewhere: a page with `href`, else what its tap opens. `value` says what is set now. */
export default function ActionRow({ label, detail, value, href, ref, ...button }: {
  label: ReactNode; detail?: ReactNode; value?: ReactNode; href?: string; ref?: Ref<HTMLButtonElement>;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value" | "className">) {
  const look = "tap flex min-h-12 w-full items-center gap-3 py-1 text-left no-underline disabled:opacity-60";
  const line = <>
    <span className="flex min-w-0 flex-1 flex-col"><span className={ROW_TITLE}>{label}</span>{detail && <span className={CAPTION}>{detail}</span>}</span>
    {value && <span className={`shrink-0 ${CAPTION}`}>{value}</span>}
    <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" /></>;
  return href ? <Link href={href} className={look}>{line}</Link> : <button type="button" ref={ref} className={look} {...button}>{line}</button>;
}
