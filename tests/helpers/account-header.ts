/** Extracts `x-smc-account` from a Supabase auth cookie (`sb-*-auth-token`, chunked/base64). */
export function accountHeaderFromCookie(cookie?: string): Record<string, string> {
  if (!cookie) return {};
  const parts = cookie.split(/;\s*/).map((pair) => {
    const at = pair.indexOf("=");
    return { name: pair.slice(0, at), value: decodeURIComponent(pair.slice(at + 1)) };
  }).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name));
  if (!parts.length) return {};
  const chunk = (name: string) => Number(/\.(\d+)$/.exec(name)?.[1] ?? -1);
  let raw = parts.sort((a, b) => chunk(a.name) - chunk(b.name)).map((c) => c.value).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64").toString("utf8");
  const payload = (JSON.parse(raw) as { access_token?: string }).access_token?.split(".")[1];
  const sub = payload ? (JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as { sub?: string }).sub : undefined;
  return sub ? { "x-smc-account": sub } : {};
}
