export function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

export function queryChain(maybeSingleResult: unknown) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "ilike", "limit", "order", "range"]) {
    chain[method] = () => chain;
  }
  chain.maybeSingle = async () => maybeSingleResult;
  return chain;
}
