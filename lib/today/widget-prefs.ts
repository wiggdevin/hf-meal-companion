/**
 * The Day card's live widget (owner, 2026-10-05): which panels it carries, in what order, and whether
 * the user left it open. Kept on this device per account (backend lane: a `diet_prefs.widget` key can
 * carry it across devices later). Every read survives a missing, blocked or corrupt store and falls
 * back to the defaults; a write that fails keeps the choice for this session only.
 */

export const WIDGET_PANELS = ["kcalLeft", "kcalEaten", "macros", "rings", "macroRings", "water"] as const;
/** Panels never offered as a plain "Add": shown only while their own gate says so, and added to or
 *  removed from the saved order by that gate (lib/today/rebalance-widget.ts), never by the tray. */
export const CONDITIONAL_PANELS = ["rebalance"] as const;
export type WidgetPanel = (typeof WIDGET_PANELS)[number] | (typeof CONDITIONAL_PANELS)[number];

export type WidgetPrefs = { panels: WidgetPanel[]; expanded: boolean; index: number };

export const DEFAULT_PREFS: WidgetPrefs = { panels: ["kcalLeft", "macros", "water"], expanded: false, index: 0 };

const ALL_PANELS: readonly string[] = [...WIDGET_PANELS, ...CONDITIONAL_PANELS];

const isPanel = (value: unknown): value is WidgetPanel =>
  typeof value === "string" && ALL_PANELS.includes(value);

/** A stored value read back: unknown panels dropped, duplicates removed, never empty. */
export function cleanPrefs(raw: unknown): WidgetPrefs {
  if (typeof raw !== "object" || raw === null) return DEFAULT_PREFS;
  const record = raw as Record<string, unknown>;
  const panels = Array.isArray(record.panels)
    ? [...new Set(record.panels.filter(isPanel))] : DEFAULT_PREFS.panels;
  const kept = panels.length > 0 ? panels : DEFAULT_PREFS.panels;
  const index = typeof record.index === "number" && Number.isInteger(record.index)
    ? Math.min(Math.max(record.index, 0), kept.length - 1) : 0;
  return { panels: kept, expanded: record.expanded === true, index };
}
