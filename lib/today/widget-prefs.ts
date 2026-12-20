/** Per-account Day-card widget preferences and sanitizer. Pure. */
export const WIDGET_PANELS = ["kcalLeft", "kcalEaten", "macros", "rings", "macroRings", "water"] as const;
const CONDITIONAL_PANELS = ["rebalance"] as const;
export type WidgetPanel = (typeof WIDGET_PANELS)[number] | (typeof CONDITIONAL_PANELS)[number];
type WidgetPrefs = { panels: WidgetPanel[]; expanded: boolean; index: number };

export const DEFAULT_PREFS: WidgetPrefs = { panels: ["kcalLeft", "macros", "water"], expanded: false, index: 0 };
const ALL_PANELS: readonly string[] = [...WIDGET_PANELS, ...CONDITIONAL_PANELS];
const isPanel = (v: unknown): v is WidgetPanel => typeof v === "string" && ALL_PANELS.includes(v);

export function cleanPrefs(raw: unknown): WidgetPrefs {
  if (typeof raw !== "object" || raw === null) return DEFAULT_PREFS;
  const r = raw as Record<string, unknown>;
  const panels = Array.isArray(r.panels) ? [...new Set(r.panels.filter(isPanel))] : DEFAULT_PREFS.panels;
  const kept = panels.length > 0 ? panels : DEFAULT_PREFS.panels;
  const index = typeof r.index === "number" && Number.isInteger(r.index) ? Math.min(Math.max(r.index, 0), kept.length - 1) : 0;
  return { panels: kept, expanded: r.expanded === true, index };
}
