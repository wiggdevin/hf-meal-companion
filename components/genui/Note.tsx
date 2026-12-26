import type { GenUiProps } from "@/lib/genui/catalog";

export default function Note({ eyebrow, text, bare = false }: GenUiProps<"Note"> & { bare?: boolean }) {
  return <div data-ui-note="true" className={bare ? "flex flex-col gap-1 text-body-md text-charcoal" : "gen-note"}>
    {eyebrow && <p className="m-0 text-eyebrow font-semibold uppercase tracking-eyebrow">{eyebrow}</p>}
    <p className="m-0">{text}</p>
  </div>;
}
