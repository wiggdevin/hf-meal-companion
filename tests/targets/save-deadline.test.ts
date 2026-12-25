/** A target save that gets no answer gives up, so the saves behind it can go on. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { postTargets } from "@/lib/estimator-client";
import { DEADLINES, DeadlineExceeded } from "@/lib/fetch-with-deadline";
import { restoreTargetRevisionOnline } from "@/lib/targets/client";

beforeEach(() => { vi.useFakeTimers(); bindAccount("11111111-1111-4111-8111-111111111111"); });
afterEach(() => { unbindAccount(); vi.useRealTimers(); });

it.each([
  ["typed numbers", (silent: typeof fetch) => postTargets({} as never, silent)],
  ["a target made from the profile", (silent: typeof fetch) => restoreTargetRevisionOnline("target-1", "2026-12-25", silent)],
])("gives up on %s after the time for a save", async (_, save) => {
  const silent = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const outcome = save(silent).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(DEADLINES.commit);
  expect(await outcome).toBeInstanceOf(DeadlineExceeded);
  expect(silent).toHaveBeenCalledTimes(1);
});
