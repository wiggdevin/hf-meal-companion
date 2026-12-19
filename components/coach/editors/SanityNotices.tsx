import type { SanityAnnotation, TypicalServing } from "@/lib/log/sanity-types";
import { preferenceNotVerified, type PolicyNotice } from "@/components/coach/editors/not-verified";
const COPY: Record<SanityAnnotation["warnings"][number]["level"], string | null> = {
  tiny: "Looks like a small portion for one serving.", implausible: "That portion looks too large for one serving.",
  not_food: "This may not be food or drink.", far_too_small: "Looks far too small for one serving.",
  small: "Looks like a small portion for one serving.", typical: null,
  large: "Looks like a large portion for one serving.", far_too_large: "Looks far too large for one serving.",
};
export const sanityWarningCopy = (level: SanityAnnotation["warnings"][number]["level"]) => COPY[level];
export default function SanityNotices({ sanity, policy, typicalServing, grams, onUseTypical }: {
  sanity?: SanityAnnotation; policy: PolicyNotice; typicalServing?: TypicalServing;
  grams: number; onUseTypical?: (serving: TypicalServing) => void;
}) {
  const warnings = sanity?.warnings.flatMap((w) => (COPY[w.level] ? [{ ...w, copy: COPY[w.level]! }] : [])) ?? [];
  const showTypical = !!typicalServing && !!onUseTypical && Math.abs(typicalServing.grams - grams) >= 0.1
    && warnings.some((w) => w.kind === "portion");
  const notVerified = preferenceNotVerified(sanity, policy);
  if (!warnings.length && !notVerified && !showTypical) return null;
  return <div className="flex flex-col items-start gap-2">
    {warnings.map((w, i) => <span key={`${w.kind}-${w.level}-${i}`} className="pill inline-flex">
      <span className="pill-in px-3 py-2 text-tiny font-normal text-alert">{w.copy}</span></span>)}
    {notVerified && <span className="pill inline-flex">
      <span className="pill-in px-3 py-2 text-tiny font-normal text-amber">
        We could not verify this food for your preferences.</span></span>}
    {showTypical && <button type="button" onClick={() => onUseTypical(typicalServing)}
      className="tap min-h-11 px-1 text-tiny font-normal text-charcoal underline" style={{ minHeight: 44 }}
      title={`${typicalServing.label} · ${typicalServing.grams} g`}>Use typical serving</button>}
  </div>;
}
