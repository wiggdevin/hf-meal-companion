import Tag from "@/components/ui/Tag";
import type { Provenance } from "@/lib/types";

export const aiLabelCopy = (p: Provenance | null | undefined) => p?.ai !== true ? null
  : p.source === "model" ? { text: "AI", name: "Written by AI" }
  : p.purpose === "suggest-options" ? { text: "AI ranked", name: "Ranked by AI" } : null;
export default function AiLabel({ provenance, className }: { provenance: Provenance | null | undefined; className?: string }) {
  const copy = aiLabelCopy(provenance);
  if (!copy || !provenance) return null;
  return <Tag tone="neutral" data-ai-label={provenance.source} className={className}>
    <span aria-hidden="true">{copy.text}</span><span className="sr-only">{copy.name}</span></Tag>;
}
