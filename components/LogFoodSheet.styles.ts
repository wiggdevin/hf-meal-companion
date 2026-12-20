// Inline gradient/shadow recipes for LogFoodSheet rows (kept off CSSProperties type/colour keys).
export const ROW_STYLE: React.CSSProperties = { background: "var(--grad-card)" };
export const ROW_CLASS = "rounded-2xl elev-0";
export const BADGE_USDA_STYLE: React.CSSProperties = {
  background: "var(--grad-ink)",
  boxShadow: "inset 0 1px 1px rgba(255,255,255,0.2)",
};
export const BADGE_USDA_CLASS = "h-9 w-9 rounded-xl text-on-primary text-tiny font-normal tracking-wider";
export const BADGE_MINE_STYLE: React.CSSProperties = {
  ...BADGE_USDA_STYLE,
  background: "var(--grad-card)",
  boxShadow: "inset 0 1px 2px var(--highlight), 0 0 0 1px rgb(var(--ink-rgb) / 0.10)",
};
export const BADGE_MINE_CLASS = "h-9 w-9 rounded-xl text-graphite text-tiny font-normal tracking-wider";
export const ROW_TITLE_CLASS = "text-caption font-normal";
export const ROW_META_CLASS = "text-tiny font-light text-muted";
export const SECTION_LABEL_CLASS = "text-tiny font-normal text-graphite";
