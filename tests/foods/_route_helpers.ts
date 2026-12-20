export const postJson = (url: string, body: unknown, raw?: string) => new Request(url, {
  method: "POST", headers: { "content-type": "application/json" }, body: raw ?? JSON.stringify(body),
});

export function mockChain(result: { data: unknown[] | null; error: { message: string } | null }) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "order", "limit", "gte", "not", "gt", "lte"]) b[m] = () => b;
  b.range = () => Promise.resolve(result);
  b.maybeSingle = () => Promise.resolve({ data: result.data?.[0] ?? null, error: result.error });
  b.single = b.maybeSingle;
  b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
  return b;
}
