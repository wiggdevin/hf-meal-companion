/** Pure query, map, and error helpers shared by log and meal-snapshot server modules. */
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : "unknown");
export const errName = (e: unknown): string => (e instanceof Error ? e.name : "unknown");
export async function queryData<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw error;
  return data as T;
}
export const queryRows = async <T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> =>
  (await queryData<T[] | null>(q)) ?? [];
export function pushMap<K, V>(map: Map<K, V[]>, key: K, ...values: V[]): void {
  const list = map.get(key);
  if (list) list.push(...values);
  else map.set(key, values);
}
