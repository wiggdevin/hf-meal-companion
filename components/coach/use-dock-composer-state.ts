"use client";
import { useEffect, useSyncExternalStore } from "react";
import type { Expression } from "@/components/dash/companions";
import type { ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
export const COACH_DOCK_STATE_EVENT = "coach:dock-state";
export type DockComposerState = {
  disabled: boolean; scanDisabled: boolean; offline: boolean; thinking?: boolean;
  expression?: Expression; sendFeedbackState?: ActionFeedbackPhase; sendFeedbackClassName?: string;
};
const IDLE: DockComposerState = { disabled: false, scanDisabled: false, offline: false };
let latest: DockComposerState = IDLE;
const emit = (detail: DockComposerState) => { latest = detail; window.dispatchEvent(new CustomEvent(COACH_DOCK_STATE_EVENT, { detail })); };
export function useBroadcastDockComposerState(state: DockComposerState): void {
  useEffect(() => { emit(state); return () => emit(IDLE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.disabled, state.scanDisabled, state.offline, state.thinking, state.expression,
    state.sendFeedbackState, state.sendFeedbackClassName]);
}
const subscribe = (cb: () => void) => {
  window.addEventListener(COACH_DOCK_STATE_EVENT, cb); return () => window.removeEventListener(COACH_DOCK_STATE_EVENT, cb);
};
export const useDockComposerState = (active: boolean) => {
  const s = useSyncExternalStore(subscribe, () => latest, () => IDLE); return active ? s : IDLE;
};
