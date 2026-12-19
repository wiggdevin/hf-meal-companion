"use client";
import { getImageProps } from "next/image";
import { forwardRef, useId, type ReactNode } from "react";
import { AnimatePresence, motion, type Transition } from "motion/react";
import CloseButton from "@/components/ui/CloseButton";
import { MacroLine } from "@/components/nutrition/MacroText";
import { MACROS, type MacroKey, type MacroValues } from "@/components/nutrition/spec";
import { INSTANT, MORPH } from "@/lib/design/motion";
import { CARD_SUMMARY, MEAL_TITLE } from "@/lib/design/meal-type";
import { illustrativeMealImage, mealArtAspect } from "@/lib/today/meal-art";
import { BALANCED_PLATE_IMAGE } from "@/lib/today/meal-art-rules";
import photo from "@/components/ui/MealPhoto.module.css";

const shortName = (n: string) => n.split(",")[0].trim();
export function ingredientLine(items: readonly { name: string }[], max = 3): string {
  const names = [...new Set(items.map((i) => shortName(i.name)).filter(Boolean))];
  if (!names.length) return "";
  const shown = names.slice(0, max); const rest = names.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more`
    : shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
export const portionLine = (items: readonly { name: string; qty: number; unit: string }[]) => items.filter((i) => i.name.trim())
  .map((i) => `${Math.round(i.qty * 100) / 100}${i.unit && i.unit !== "whole" ? ` ${i.unit}` : ""} ${shortName(i.name)}`).join(" · ");
export const specificPhoto = (src: string | null) => src === BALANCED_PLATE_IMAGE ? null : src;
export const suggestionPhoto = (name: string, items: readonly { name: string }[]) => specificPhoto(illustrativeMealImage(name, items));
export type SuggestionCardData = {
  name: string; image: string | null; description?: string; values: MacroValues;
  only?: readonly MacroKey[]; tag?: ReactNode; openTag?: ReactNode;
};
function CardPhoto({ src, open, transition }: { src: string | null; open: boolean; transition: Transition }) {
  const a = src ? mealArtAspect(src) : 1;
  const img = src ? getImageProps({ src, alt: "", width: 736, height: Math.round(736 / a),
    sizes: "(max-width: 640px) 90vw, 400px" }).props : null;
  return <motion.span layout aria-hidden="true" data-suggestion-photo={src ? "photo" : "art"}
    className={`relative w-full ${open ? "h-44" : "h-24"} ${photo.clip}`} style={{ borderRadius: 16 }} transition={transition}>
    {img && <motion.img layout src={img.src} srcSet={img.srcSet} sizes={img.sizes} alt="" decoding="async" loading="lazy"
      className={photo.cover} style={{ ["--a" as string]: a }} transition={transition} />}
  </motion.span>;
}
const FIG = "min-w-0 max-w-full";

/** Expandable suggestion card shared across recipe hub, swaps, and menu picks. */
const SuggestionCard = forwardRef<HTMLDivElement, SuggestionCardData & {
  open?: boolean; detail?: ReactNode; showDetail?: boolean; onOpen?: () => void; onClose?: () => void;
  onDetailGone?: () => void; nested?: boolean; reduce?: boolean;
  buttonRef?: (node: HTMLButtonElement | null) => void; buttonProps?: Record<string, unknown>;
}>(function SuggestionCard({ name, image, description, values, only, tag, openTag, open = false, detail,
  showDetail = open, onOpen, onClose, onDetailGone, nested = false, reduce = false, buttonRef, buttonProps }, ref) {
  const id = useId(); const shownTag = open && openTag !== undefined ? openTag : tag;
  const keys = only ?? MACROS; const morph = reduce ? INSTANT : MORPH.frame;
  const glide = { layout: "position" as const, transition: morph };
  const surface = nested ? "border-[color:var(--hairline-card)] [background:var(--grad-card-inset)]" : "shell border-hairline bg-surface";
  const describedBy = [tag ? `${id}-tag` : null, buttonProps?.["aria-describedby"]]
    .filter((p): p is string => typeof p === "string" && p !== "").join(" ") || undefined;
  return <motion.div ref={ref} layout transition={morph} data-recipe-card="" data-open={open || undefined}
    role={open ? "group" : undefined} aria-label={open ? name : undefined} tabIndex={open ? -1 : undefined}
    onKeyDown={open ? (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose?.(); } } : undefined}
    style={{ borderRadius: 24 }}
    className={`${surface} relative flex w-full flex-col gap-2 border p-2 pb-3 text-left outline-none ${open ? "" : "tap"}`.trim()}>
    {!open && onOpen && <button ref={buttonRef} type="button" aria-expanded={false}
      aria-labelledby={`${id}-name ${id}-about ${id}-figures`} onClick={onOpen} {...buttonProps}
      aria-describedby={describedBy} className="absolute inset-0 z-10 rounded-[inherit]" />}
    <CardPhoto src={image} open={open} transition={morph} />
    {open && onClose && <CloseButton onPhoto onClick={onClose} label={`Close ${name}`} className="absolute top-4 right-4 z-20" />}
    <span className="flex min-w-0 flex-1 flex-col gap-1 px-2">
      <motion.span {...glide} className="flex min-w-0 items-start justify-between gap-2">
        <span id={`${id}-name`} className={`min-w-0 ${open ? MEAL_TITLE.standard : `line-clamp-2 ${MEAL_TITLE.compact}`}`}>{name}</span>
      </motion.span>
      {description && <motion.span {...glide} id={`${id}-about`}
        className={`${CARD_SUMMARY} ${open ? "" : "truncate"}`}>{description}</motion.span>}
      <motion.span {...glide} id={`${id}-figures`} className="flex min-w-0 max-w-full flex-col gap-0.5 tabular-nums">
        {keys.length <= 2 ? <MacroLine values={values} only={keys} className={FIG} /> : <>
          <MacroLine values={values} only={keys.filter((k) => k === "kcal")} className={FIG} />
          <MacroLine values={values} only={keys.filter((k) => k !== "kcal")} label="letter" className={FIG} /></>}
      </motion.span>
      {shownTag && <motion.span {...glide} id={`${id}-tag`} className="mt-auto pt-0.5">{shownTag}</motion.span>}
    </span>
    <AnimatePresence initial={false} onExitComplete={onDetailGone}>
      {open && showDetail && detail && <motion.div key="detail" layout="position" className="min-w-0 px-2 pt-1"
        initial={{ opacity: 0 }} animate={{ opacity: 1, transition: reduce ? INSTANT : MORPH.contentIn }}
        exit={{ opacity: 0, transition: reduce ? INSTANT : MORPH.contentOut }}>{detail}</motion.div>}
    </AnimatePresence>
  </motion.div>;
});
export default SuggestionCard;
