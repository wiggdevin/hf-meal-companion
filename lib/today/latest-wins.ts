/** Serializes async writes so only the newest queued value runs after an in-flight write settles. */
export function latestWins<T>(write: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let pending: { value: T } | null = null;
  let running: Promise<void> | null = null;
  return (value) => {
    pending = { value };
    running ??= (async () => {
      try {
        while (pending) {
          const next = pending.value;
          pending = null;
          await write(next);
        }
      } finally { pending = null; running = null; }
    })();
    return running;
  };
}
