import { readdirSync, readFileSync } from "node:fs";
import type { Media } from "@/lib/ai/payloads";

export type Row = Record<string, unknown>;
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const jevBody = (
  answers: Row = { claims_unlisted_action: { type: "noul", noul: 0.99 } },
  usage = { input_tokens: 421, output_tokens: 76 },
) => ({ model: "jev-1.13.0", answers, usage });
export const orBody = (content: unknown, usage: Record<string, number> = {}) => ({
  choices: [{ message: { content: JSON.stringify(content) } }],
  usage: { prompt_tokens: 10, completion_tokens: 5, ...usage },
});
export function countingMedia(byteLength: number): { media: Media; reads: () => number } {
  const raw = new Uint8Array(byteLength).fill(9);
  let reads = 0;
  return { media: { mimeType: "image/jpeg", get bytes() { reads += 1; return new Uint8Array(raw); } }, reads: () => reads };
}
export const stripComments = (file: string) =>
  readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
export const sourceFiles = (dir: string, ext = /\.(ts|tsx)$/, skip = /\.test\.tsx?$/) =>
  (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => !f.split("/").includes("node_modules") && ext.test(f) && !skip.test(f)).map((f) => `${dir}/${f}`);
export const abortErr = (message: string) => Object.assign(new Error(message), { name: "AbortError" });
