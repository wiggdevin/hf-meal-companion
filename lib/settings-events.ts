export const SETTINGS_CHANGED_EVENT = "meal-companion:settings-changed";
export function announceSettingsChanged(): void {
  globalThis.dispatchEvent?.(new Event(SETTINGS_CHANGED_EVENT));
}
