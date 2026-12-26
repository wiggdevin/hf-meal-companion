import "server-only";
import { createContext, Script } from "node:vm";

const RUN = new Script("work()");
/** Runs one piece of work after the other: each may take `each` ms, and all together `all` ms. What takes longer is stopped, and its answer is null.
 *  For patterns that read a text from outside: one that nobody thought of can keep a pattern busy for minutes, and nothing else stops it. */
export function timeLimit(each: number, all: number): <T>(work: () => T) => T | null {
  const room = createContext({ work: null as unknown }); let left = all;
  return <T>(work: () => T): T | null => {
    if (left < 1) return null;
    const start = performance.now(); room.work = work;
    try { return RUN.runInContext(room, { timeout: Math.ceil(Math.min(each, left)) }) as T; }
    catch (error) { if ((error as NodeJS.ErrnoException | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null; throw error; }
    finally { left -= performance.now() - start; room.work = null; }
  };
}
