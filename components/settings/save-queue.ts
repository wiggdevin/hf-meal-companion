/** One line for the saves of all settings screens. It outlives a screen, so the next one knows about a save that a person left behind. */
const open = new Set<Promise<unknown>>();
let last: Promise<unknown> = Promise.resolve();

/** Runs `save` after every save before it. Ask at the tap, not when it is about to run, or the next screen cannot see it. */
export function inTurn<T>(save: () => T | Promise<T>): Promise<T> {
  const run = last.catch(() => {}).then(save), done = () => { open.delete(run); };
  last = run; open.add(run); void run.then(done, done);
  return run;
}
/** Settles once every save that is on its way or still waiting now has settled. Null when there is none. */
export const openSaves = () => (open.size === 0 ? null : Promise.allSettled([...open]));
