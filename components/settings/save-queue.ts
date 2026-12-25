/**
 * The saves of all settings screens, in two lines: what changes the targets, which the server has to answer, and how the agent
 * talks, which is saved on the phone. They outlive a screen, so the next one knows about a save that a person left behind.
 */
type Line = "targets" | "agent";
const open = new Set<Promise<unknown>>();
const last: Record<Line, Promise<unknown>> = { targets: Promise.resolve(), agent: Promise.resolve() };

/** Runs `save` after every save before it in its line. Ask at the tap, not when it is about to run, or the next screen cannot see it. */
export function inTurn<T>(save: () => T | Promise<T>, line: Line = "targets"): Promise<T> {
  const run = last[line].catch(() => {}).then(save), done = () => { open.delete(run); };
  last[line] = run; open.add(run); void run.then(done, done);
  return run;
}
/** Settles once every save that is on its way or still waiting now has settled. Null when there is none. */
export const openSaves = () => (open.size === 0 ? null : Promise.allSettled([...open]));
