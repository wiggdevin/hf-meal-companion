/** Fetches public HTTPS recipe pages for link paste; enforces SSRF checks inside the socket's DNS lookup. */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { HttpError } from "@/lib/server/auth";

export const MAX_RECIPE_PAGE_BYTES = 1_500_000;
const [MAX_REDIRECTS, TIMEOUT_MS] = [3, 5_000];

function privateV4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0))
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
}

function ipv6Words(address: string): number[] | null {
  let text = address.toLowerCase();
  if (isIP(text) !== 6) return null;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [headText, tailText] = text.split("::");
  const head = headText ? headText.split(":") : [];
  const tail = tailText ? tailText.split(":") : [];
  const parts = tailText !== undefined ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  const words = parts.map((part) => parseInt(part, 16));
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved, NAT64, 6to4, Teredo, and doc addresses. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) return privateV4(address);
  const w = ipv6Words(address);
  if (!w) return true;
  if (w.slice(0, 5).every((word) => word === 0) && w[5] === 0xffff) {
    return privateV4(`${w[6] >> 8}.${w[6] & 0xff}.${w[7] >> 8}.${w[7] & 0xff}`);
  }
  return w[0] < 0x100 || (w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xff80) === 0xfe80
    || (w[0] & 0xff00) === 0xff00 || w[0] === 0x2002
    || (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8));
}

export function checkRecipeUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new HttpError(422, "bad_url", "That link can’t be read."); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new HttpError(422, "bad_url", "Use a full https:// recipe link.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host) || host === "localhost" || /\.(localhost|local|internal)$/.test(host)) {
    throw new HttpError(422, "bad_url", "That link can’t be read.");
  }
  return url;
}

type Resolve = (hostname: string, options: { all: true },
  callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

export type RecipeFetchDeps = { lookup?: Resolve; request?: typeof httpsRequest };
class TooLarge extends Error {}

function publicLookup(resolve: Resolve): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, list) => {
      if (error) return callback(error, "", 4);
      if (!list.length || list.some((entry) => isPrivateAddress(entry.address))) {
        return callback(new Error("blocked address"), "", 4);
      }
      if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

function getOnce(url: URL, signal: AbortSignal, lookup: LookupFunction, request: typeof httpsRequest):
  Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    const req = request(url, {
      method: "GET", lookup, signal,
      headers: { accept: "text/html,application/xhtml+xml", "user-agent": "MealCompanion/1.0 (+recipe link)" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        return finish(() => resolve({ status, location: res.headers.location, body: "" }));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        if (settled) return;
        if ((size += chunk.length) > MAX_RECIPE_PAGE_BYTES) {
          finish(() => reject(new TooLarge()));
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      // Close without `end` fails rather than returning a truncated body.
      res.on("end", () => finish(() => resolve({ status, body: Buffer.concat(chunks).toString("utf8") })));
      res.on("close", () => finish(() => reject(new Error("closed before end"))));
      res.on("error", (error) => finish(() => reject(error)));
    });
    req.on("error", (error) => finish(() => reject(error)));
    req.end();
  });
}

export async function fetchRecipePage(raw: string, deps: RecipeFetchDeps = {}): Promise<string> {
  const lookup = publicLookup(deps.lookup ?? ((h, o, cb) => dnsLookup(h, o, cb)));
  const request = deps.request ?? httpsRequest;
  let url = checkRecipeUrl(raw);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Awaited<ReturnType<typeof getOnce>>;
    try { res = await getOnce(url, signal, lookup, request); }
    catch (error) {
      throw error instanceof TooLarge
        ? new HttpError(422, "too_large", "That page is too large to read. Try another link or a photo.")
        : new HttpError(422, "unreachable", "That page didn’t open. Try another link or a photo.");
    }
    if (res.location) {
      try { url = checkRecipeUrl(new URL(res.location, url).toString()); }
      catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(422, "bad_redirect", "That link sends you somewhere that can’t be read.");
      }
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HttpError(422, "unreachable", "That page didn’t open. Try another link or a photo.");
    }
    return res.body;
  }
  throw new HttpError(422, "unreachable", "That page redirects too many times.");
}
