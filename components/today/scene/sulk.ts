/** Poke-only sulk state machine (OD19: food/water never trigger sulking). */
export type Pose = "fishing" | "sulk" | "lookback" | "annoyed";
type Reaction = "greet" | "lookBack" | "annoyed" | "ignored";
type SulkState = { pokeUntil: number; lookUntil: number; annoyedUntil: number; pokes: number[] };

const POKE_WINDOW_MS = 8000;
export const POKE_SULK_MS = 6000;
export const LOOK_BACK_MS = 1850;
export const ANNOYED_MS = 3000;
export const SULK_LINES = { poke: "Sprout takes a moment.", annoyed: "Sprout wants a little space." } as const;

export const initialSulk = (): SulkState => ({ pokeUntil: 0, lookUntil: 0, annoyedUntil: 0, pokes: [] });
const sulkMode = (state: SulkState, now: number) => (now < state.pokeUntil ? "poke" : "none");

export function poke(state: SulkState, now: number): { state: SulkState; reaction: Reaction } {
  if (now < state.annoyedUntil) return { state, reaction: "ignored" };
  const pokes = [...state.pokes.filter((t) => now - t < POKE_WINDOW_MS), now];
  if (pokes.length >= 4) return { state: { ...state, pokes: [], lookUntil: 0, annoyedUntil: now + ANNOYED_MS }, reaction: "annoyed" };
  if (sulkMode(state, now) !== "none") return { state: { ...state, pokes, lookUntil: now + LOOK_BACK_MS }, reaction: "lookBack" };
  if (pokes.length === 3) {
    return { state: { ...state, pokes, pokeUntil: now + POKE_SULK_MS, lookUntil: now + LOOK_BACK_MS }, reaction: "lookBack" };
  }
  return { state: { ...state, pokes }, reaction: "greet" };
}

export function pose(state: SulkState, now: number): Pose {
  if (now < state.annoyedUntil) return "annoyed";
  return sulkMode(state, now) === "none" ? "fishing" : now < state.lookUntil ? "lookback" : "sulk";
}

export function sulkLine(state: SulkState, now: number): string | null {
  if (now < state.annoyedUntil) return SULK_LINES.annoyed;
  return sulkMode(state, now) === "poke" ? SULK_LINES.poke : null;
}

export function nextChange(state: SulkState, now: number): number | null {
  const times = [state.pokeUntil, state.lookUntil, state.annoyedUntil].filter((t) => t > now);
  return times.length ? Math.min(...times) : null;
}
