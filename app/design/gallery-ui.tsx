import type { ReactNode } from "react";

export const GalleryBlock = ({ title, note, className = "gap-3", titleClass = "section-title m-0 px-1 text-heading-sm font-semibold", children }: {
  title: string; note?: string; className?: string; titleClass?: string; children: ReactNode;
}) => (
  <section aria-label={title} className={`flex flex-col ${className}`}>
    <div className="flex flex-col gap-0.5 px-1">
      <h2 className={titleClass}>{title}</h2>
      {note && <p className="m-0 text-tiny text-muted">{note}</p>}
    </div>
    {children}
  </section>
);
