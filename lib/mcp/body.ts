/** Capped MCP JSON-RPC body parsing and per-message scope aggregation. */
import { HttpError } from "@/lib/server/auth";
import type { TokenScope } from "@/lib/server/privileged";
export const MAX_BODY_BYTES = 64 * 1024;
type Message = Record<string, unknown>;
const tooLarge = () => new HttpError(413, "too_large", `Body over ${MAX_BODY_BYTES} bytes.`);
const isObject = (v: unknown): v is Message => typeof v === "object" && v !== null && !Array.isArray(v);
export function rejectDeclaredOversize(req: Request): void {
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) throw tooLarge();
}
export async function readCappedText(req: Request): Promise<string> {
  rejectDeclaredOversize(req);
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel().catch(() => undefined); throw tooLarge(); }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
export function parseMessages(raw: string): Message[] {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, "bad_request", "Body is not JSON."); }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (!list.length || !list.every(isObject)) {
    throw new HttpError(400, "bad_request", "Body must be a JSON-RPC message or a batch of them.");
  }
  return list;
}
export function scopesForMessages(messages: Message[], toolScopes: Record<string, TokenScope>): Set<TokenScope> {
  const required = new Set<TokenScope>();
  for (const message of messages) {
    const name = isObject(message.params) ? message.params.name : undefined;
    const known = message.method === "tools/call" && typeof name === "string" && Object.hasOwn(toolScopes, name);
    required.add(known ? toolScopes[name as string] : "read");
  }
  return required;
}
