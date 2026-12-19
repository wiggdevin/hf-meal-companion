// Fences direct Supabase calls before and after execution against account switches.
import { assertCurrent, type AccountHandle } from "./account";

export async function withAccount<T>(h: AccountHandle, run: (userId: string) => PromiseLike<T>): Promise<T> {
  assertCurrent(h);
  const result = await run(h.userId);
  assertCurrent(h);
  return result;
}
