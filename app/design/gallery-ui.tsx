import type { ReactNode } from "react";
export const GalleryMain = ({ title, className = "max-w-[420px] gap-6 py-8", headingClass = "text-title", children }: {
  title: string; className?: string; headingClass?: string; children: ReactNode;
}) => <main className={`mx-auto flex w-full flex-col px-4 ${className}`}>
  <h1 className={`m-0 text-charcoal ${headingClass}`}>{title}</h1>{children}</main>;
export const GalleryBlock = ({ title, note, className = "gap-3",
  titleClass = "section-title m-0 px-1 text-heading-sm font-semibold", children }: {
  title: string; note?: string; className?: string; titleClass?: string; children: ReactNode;
}) => <section aria-label={title} className={`flex flex-col ${className}`}>
  <div className="flex flex-col gap-0.5 px-1"><h2 className={titleClass}>{title}</h2>
    {note && <p className="m-0 text-tiny text-muted">{note}</p>}</div>{children}</section>;
export const GalleryCard = ({ label, children }: { label?: string; children: ReactNode }) => <div className="shell">
  <div className="surface flex flex-col gap-3 p-4">{label && <span className="eyebrow text-muted">{label}</span>}{children}</div></div>;
