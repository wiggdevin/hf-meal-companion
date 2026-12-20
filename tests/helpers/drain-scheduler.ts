// Flush React scheduler setImmediate tasks before jsdom teardown (2 FIFO turns).
import { afterAll } from "vitest";

afterAll(async () => {
  if (typeof window === "undefined") return;
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
});
