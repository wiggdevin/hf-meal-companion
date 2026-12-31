type Cursor = { s: string; i: number };
const SIMPLE_ESCAPES: Record<string, string> = { "\"": "\"", "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
const skipWs = (c: Cursor) => { while (c.i < c.s.length && /\s/.test(c.s[c.i])) c.i += 1; };

function readString(c: Cursor): { value: string; done: boolean } {
  c.i += 1; let value = "";
  while (c.i < c.s.length) {
    const ch = c.s[c.i];
    if (ch === "\"") { c.i += 1; return { value, done: true }; }
    if (ch !== "\\") { value += ch; c.i += 1; continue; }
    const next = c.s[c.i + 1];
    if (next === undefined) return { value, done: false };
    if (next === "u") {
      const hex = c.s.slice(c.i + 2, c.i + 6);
      if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) return { value, done: false };
      value += String.fromCharCode(parseInt(hex, 16)); c.i += 6; continue;
    }
    value += SIMPLE_ESCAPES[next] ?? next; c.i += 2;
  }
  return { value, done: false };
}
function skipValue(c: Cursor): boolean {
  skipWs(c);
  const ch = c.s[c.i];
  if (ch === undefined) return false;
  if (ch === "\"") return readString(c).done;
  if (ch === "{" || ch === "[") {
    let depth = 0;
    while (c.i < c.s.length) {
      const cur = c.s[c.i];
      if (cur === "\"") { if (!readString(c).done) return false; continue; }
      if (cur === "{" || cur === "[") depth += 1;
      if ((cur === "}" || cur === "]") && --depth === 0) { c.i += 1; return true; }
      c.i += 1;
    }
    return false;
  }
  while (c.i < c.s.length && !/[,}\]\s]/.test(c.s[c.i])) c.i += 1;
  return c.i < c.s.length;
}
/** The top-level `text` of a streaming JSON step, only once `kind === "final"`. `done`: its closing quote is there too. */
export const draftOf = (raw: string): { value: string; done: boolean } | null => finalOf(raw)?.text ?? null;
/** What the step wrote before its text: its actions and its cards. Null when they are not there yet, so nobody knows what comes with the words. */
export function besideDraft(raw: string): { actions: unknown[]; suggestions: unknown[] } | null {
  const before = finalOf(raw)?.before;
  try {
    const { actions, suggestions } = JSON.parse(`${before?.replace(/,\s*$/, "")}}`) as Record<string, unknown>;
    return Array.isArray(actions) && Array.isArray(suggestions) ? { actions, suggestions } : null;
  } catch { return null; }
}
function finalOf(raw: string): { text: { value: string; done: boolean }; before: string } | null {
  const trimmed = raw.trimStart();
  const s = trimmed.startsWith("```") ? (trimmed.indexOf("\n") === -1 ? "" : trimmed.slice(trimmed.indexOf("\n") + 1)) : trimmed;
  const c: Cursor = { s, i: 0 };
  skipWs(c); if (c.s[c.i] !== "{") return null; c.i += 1;
  let kind: string | null = null, text: { value: string; done: boolean } | null = null, before = "";
  for (;;) {
    skipWs(c); const ch = c.s[c.i];
    if (ch === undefined || ch === "}") break;
    if (ch === ",") { c.i += 1; continue; }
    if (ch !== "\"") return null;
    const at = c.i, key = readString(c); if (!key.done) break;
    skipWs(c); if (c.s[c.i] !== ":") break; c.i += 1;
    skipWs(c); if (c.i >= c.s.length) break;
    if ((key.value === "kind" || key.value === "text") && c.s[c.i] === "\"") {
      const value = readString(c);
      if (key.value === "text") { text = value; before = s.slice(0, at); } else if (value.done) kind = value.value;
      if (!value.done) break;
      continue;
    }
    if (!skipValue(c)) break;
  }
  return kind === "final" && text ? { text, before } : null;
}

/** The end of a sentence or of a line. The "1." of a list is none, and neither is a point with no space behind it: "2.5 g". */
const END = /(?<!(?:^|\n)\s*\d{1,3})[.!?\u2026]+["'\u201d\u2019)\]*]*(?=\s)|[\u3002\uff01\uff1f]|\n/gu;
/** The sentences and lines of a text that are finished while the rest is still being written. */
export function finishedPart({ value, done }: { value: string; done: boolean }): string {
  const last = done ? undefined : [...value.matchAll(END)].at(-1);
  return done ? value : last ? value.slice(0, last.index + last[0].length) : "";
}
