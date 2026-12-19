export const ids = (n: number) => Array.from({ length: n }, (_, i) => `u-${String(i).padStart(5, "0")}`);

export function listing(keys: string[]) {
  const calls: (string | null)[] = [];
  const page = async (after: string | null, size: number) => {
    calls.push(after);
    return { data: keys.filter((k) => after === null || k > after).slice(0, size), error: null };
  };
  return { page, calls };
}
