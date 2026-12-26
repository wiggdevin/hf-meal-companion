"use client";
import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

/** One pop-up at a time (2026-12-24): when a pop-up opens over another one, the one below steps aside until it closes. */
type Turn = { id: string; within: readonly string[]; stays: boolean };
const NONE: readonly string[] = [];
let turns: readonly Turn[] = [];
const watchers = new Set<() => void>();
const set = (next: readonly Turn[]) => { turns = next; for (const tell of [...watchers]) tell(); };
const watch = (tell: () => void) => { watchers.add(tell); return () => { watchers.delete(tell); }; };

/** The pop-ups around this place in the tree, outermost first. */
export const WithinModal = createContext<readonly string[]>(NONE);

/** The home screen keeps its own layers for now (owner, 2026-12-24): a pop-up below stays drawn, and only the top one takes the keys. */
const exempt = () => typeof window !== "undefined" && window.location.pathname === "/";

function enter(turn: Turn): () => void {
  // A pop-up and the one inside it can mount together, the inner one first: the outer one still goes below.
  const above = turns.findIndex((t) => t.within.includes(turn.id));
  set(above < 0 ? [...turns, turn] : [...turns.slice(0, above), turn, ...turns.slice(above)]);
  return () => set(turns.filter((t) => t !== turn));
}

/** `covered`: another pop-up is on top, so show nothing. `nested`: opened from inside another one, so draw it in `document.body`.
 *  `within`: give it to `WithinModal` around the content. `onTop`: ask it when a key comes in.
 *  `everywhere`: cover on the home screen too (the pages inside Dash). */
export function useModalTurn(open: boolean, everywhere = false): { covered: boolean; nested: boolean; within: readonly string[]; onTop: () => boolean } {
  const id = useId(), outer = useContext(WithinModal);
  const within = useMemo(() => [...outer, id], [outer, id]);
  useLayoutEffect(() => { if (open) return enter({ id, within: outer, stays: !everywhere && exempt() }); }, [open, everywhere, id, outer]);
  const covered = useSyncExternalStore(watch, () => {
    const at = turns.findIndex((t) => t.id === id);
    return at >= 0 && at < turns.length - 1 && !turns[at].stays;
  }, () => false);
  const onTop = useCallback(() => turns.at(-1)?.id === id, [id]);
  return { covered, onTop, nested: outer.length > 0 && !exempt(), within };
}
