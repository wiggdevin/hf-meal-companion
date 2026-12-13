/**
 * `navigator.locks` as two tabs of one phone share it: one holder of a name at a time, the others
 * wait in order, and a waiting request leaves when its signal aborts. jsdom and Node have none.
 */
import { vi } from "vitest";

type Options = { signal?: AbortSignal };

export function fakeLocks() {
  const last = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, a: Options | (() => Promise<T>), b?: () => Promise<T>): Promise<T> {
      const work = (b ?? a) as () => Promise<T>;
      const signal = b ? (a as Options).signal : undefined;
      const before = last.get(name) ?? Promise.resolve();
      const turn = new Promise<void>((resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
        void before.then(() => resolve());
      });
      const held = turn.then(() => work());
      last.set(name, Promise.allSettled([before, held]));
      return held;
    },
  };
}

/** Gives this test's browser Web Locks; `online` as `navigator.onLine`. Undo with vi.unstubAllGlobals(). */
export function withWebLocks(online = true): void {
  vi.stubGlobal("navigator", { onLine: online, userAgent: "test", locks: fakeLocks() });
}
