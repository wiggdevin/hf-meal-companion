export type CardDensity = "hero" | "standard" | "compact";
export const MEAL_TITLE: Record<CardDensity, string> = {
  hero: "font-display text-heading font-medium leading-[1.15] tracking-[-0.02em] text-charcoal",
  standard: "font-display text-heading-sm font-medium leading-[1.2] tracking-[-0.01em] text-charcoal",
  compact: "font-display text-body font-medium leading-[1.25] text-charcoal",
};
export const CARD_SECTION = "font-sans text-body font-semibold leading-[1.25] text-charcoal";
export const CARD_SUMMARY = "font-sans text-caption font-normal leading-[1.45] text-muted";
export const CARD_BODY = "font-sans text-caption font-normal leading-normal text-charcoal";
export const CARD_AMOUNT = "font-sans text-caption font-medium tabular-nums text-graphite";
export const CARD_META = "font-sans text-tiny font-normal leading-[1.35] text-muted";
export const CARD_EYEBROW = "font-sans text-tiny font-semibold uppercase tracking-[0.08em] text-muted";
export const CARD_STEP = "font-sans text-tiny font-semibold tabular-nums text-primary";
export const ROLE_PX = {
  title: { hero: 28, standard: 20, compact: 16 },
  section: 16,
  summary: 14,
  body: 14,
  meta: 12,
  eyebrow: 12,
} as const;
