import { AccountChanged, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";

/** One line for the saves of all settings screens. It outlives a screen, so the next one knows about a save that a person left behind. */
const open = new Map<Promise<unknown>, AccountHandle | null>();
let last: Promise<unknown> = Promise.resolve();
const isHere = (h: AccountHandle | null) => (h === null ? currentAccountOrNull() === null : isCurrent(h));

/**
 * Runs `save` after every save before it. Ask at the tap, not when it is about to run, or the next screen cannot see it.
 * It belongs to the account of the tap: when somebody else has signed in by its turn, it does not run.
 */
export function inTurn<T>(save: () => T | Promise<T>): Promise<T> {
  const h = currentAccountOrNull();
  const run = last.catch(() => {}).then(() => { if (!isHere(h)) throw new AccountChanged(); return save(); });
  const done = () => { open.delete(run); };
  last = run; open.set(run, h); void run.then(done, done);
  return run;
}
/** Settles once every save of this account that is on its way or still waiting now has settled. Null when there is none. */
export function openSaves(): Promise<PromiseSettledResult<unknown>[]> | null {
  const h = currentAccountOrNull(), mine = [...open].flatMap(([run, of]) => (isHere(of) ? [run] : []));
  return mine.length === 0 ? null : Promise.allSettled(mine).then((results) => (isHere(h) ? results : []));
}
