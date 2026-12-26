/** A photo on its way from the ask box to the open chat. Without React, so the dock does not load the scanner. */
export type CaptureMethod = "photo" | "label";
export type DockIntent = { kind: CaptureMethod; file: File };
export const COACH_DOCK_ATTACH_EVENT = "coach:dock-attach";
let pendingIntent: DockIntent | null = null;
export const queueDockIntent = (intent: DockIntent) => { pendingIntent = intent; };
/** A photo that waits for a chat must not turn up in a later one, with that chat's day and meal. */
export const clearDockIntent = () => { pendingIntent = null; };
export const takeDockIntent = () => { const intent = pendingIntent; pendingIntent = null; return intent; };
export function deliverDockIntent(intent: DockIntent): void {
  const detail: DockIntent & { received?: boolean } = { ...intent };
  window.dispatchEvent(new CustomEvent(COACH_DOCK_ATTACH_EVENT, { detail }));
  if (!detail.received) queueDockIntent(intent);
}
